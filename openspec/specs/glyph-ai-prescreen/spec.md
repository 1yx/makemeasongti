# glyph-ai-prescreen Specification

## Purpose

按字表对候选字的逐笔切分与中线做 AI 视觉预审，产出可回查、绑定所审产物、不触碰人工验收字段的逐笔结论，并用校准门决定「AI 判 pass」能否作为人工复看的优先依据。所审产物＝glyph（轮廓与中线）、bridges（切法）、order（笔序）、reversed（方向）；判断（AI 的与人 的）说的是这张图，不是候选的 revision。

## Requirements

### Requirement: 字表输入与批次成员可回查

预审 skill MUST 接受 charList 字串或 charList 文件路径作为输入；文件须同时支持连写一行与一行一字两种格式。输入去空白、去重，并按目录校验每个字存在；不存在的字必须报出字名而不中止其余字。每个被审字的记录必须带候选 revision、glyph 哈希与产物指纹 `product_sha256`，使批次成员与所审版本可回查。

#### Scenario: 字串输入

- WHEN 以 `那鳞` 作为 charList 调用预审
- THEN 预审恰好处理 那 与 鳞 两字，各自记录所审候选的 revision

#### Scenario: 文件输入两种格式

- WHEN 分别以连写一行的 `残馒锡乳` 与一行一字的同四字文件调用预审
- THEN 两次得到的处理字集相同，且顺序与文件一致

#### Scenario: 含目录外字符

- WHEN 字表含目录中不存在的字符
- THEN 预审报出该字符并继续处理其余字，汇总表标明该字未审

### Requirement: 幂等与续跑

对已有仍有效的 `ai_prescreen` 的字，准备步骤 MUST 跳过不出审图页。有效＝revision 与当前候选一致，或候选重建而所审产物（glyph、bridges、order、reversed）未变（记录的 `product_sha256` 与当前候选相同）。所审产物变了的旧记录 MUST 视为过期、不出现在汇总表的结论里，重新准备时须重新出图。有效性判断 MUST 与算法版本无关：只改算法哈希、字表版本或模板而不改产物的重建，不得使记录过期。

#### Scenario: 同批二次运行

- WHEN 同一字表连续两次运行准备步骤且中间候选未变
- THEN 第二次不产生新的审图页，报告全部字为已审

#### Scenario: 候选重建而图未变

- WHEN 某字因算法哈希、字表版本或模板变化重建出新的 revision，但 glyph、bridges、order、reversed 逐字节不变
- THEN 其旧 `ai_prescreen` 仍有效，汇总表采用其结论并标「图未变」，准备步骤不出审图页

#### Scenario: 所审产物变了

- WHEN 某字重建或人工改桥后 glyph、bridges、order、reversed 有任一变化
- THEN 其旧 `ai_prescreen` 被标为过期，汇总表不采用旧结论并标「图已变」，重新准备时为该字重新出图

#### Scenario: 没有产物指纹的旧记录

- WHEN 记录没有 `product_sha256`，且其 revision 与当前候选不同
- THEN 记录视为过期；若 glyph 哈希仍相同，汇总表标「切分是否变过不明」

### Requirement: 不改人工验收字段

预审记录 MUST 只写入 `data/reviews/<hex>.json` 的 `ai_prescreen` 字段，并保留原有 `decision`、`confirmed`、`reason`、`revision`、`glyph_sha256`、`product_sha256`；预审结果不得改变 `accepted()`、`canApprove`、自动落盘或冻结产物 `data/reviewed/` 的任何判定。人工记录的 `product_sha256`（人所判产物的指纹）由服务端写人工记录时一并写入（`/api/review` 与自动落盘两条路径），用于校准时判断这条判断说的还是不是当前候选；验收仍按 revision 绑定，不受本字段影响。

#### Scenario: 已有人工退回记录的字

- WHEN 对一个 `decision` 为 `needs_review`、`confirmed` 为真的字写入 AI 判定 pass
- THEN 该字仍未被验收、仍不会被自动落盘，人工记录的 `decision`、`confirmed`、`reason` 不变

#### Scenario: 从未审过的字

- WHEN 对一个 `decision` 为 `pending` 的字写入 AI 判定 pass
- THEN 该字的验收状态仍为未验收，状态索引中 `accepted` 仍为假

### Requirement: 逐笔结论带笔号与现象

每条记录 MUST 包含逐笔结论列表，每项含笔号、笔名、判定（ok／wrong／unsure）与说明；判定 wrong 的项必须带笔号与可见现象描述；无法确定的项必须标 unsure 而不得标 ok；整字判定由逐笔结论导出（有 wrong 为 fail，否则有 unsure 为 unsure，否则 pass）。

#### Scenario: 错笔带现象

- WHEN 预审认定某字的第 16 笔横撇中线从横的右端起笔
- THEN 该字记录含 `{stroke:16, name:"横撇", verdict:"wrong", issue:…}`，整字判定为 fail

#### Scenario: 拿不准不猜

- WHEN 预审无法确定某一笔的切分是否正确
- THEN 该笔判定为 unsure，整字判定不为 pass

### Requirement: 校准门

校准 MUST 是「人对当前这张图给过的判断 × AI 对同一张图的判定」的四格表：AI 判 pass 且人验收（`reviewed_pass`）、AI 判 pass 且人退回（人工写入的 `needs_review`）、AI 判 fail／unsure 且人验收、AI 判 fail／unsure 且人退回。只有人的判断才进表（自动落盘、机器复判、跳过都不算）；人的判断 MUST 按 judgmentBinding 对得上当前候选（同候选，或图未变），AI 的记录 MUST 对当前候选有效。门 MUST 看准确率＝（AI 判 pass 且人验收）／（AI 判 pass 且人有判断），且样本数不低于约定的最小值；两者任一不满足时，汇总表与任何面向用户的展示只展示 fail 与 unsure，pass 仅保留在记录中不展示并注明原因（未校准／样本不够／准确率不达标）。漏检率（AI 判 pass 且人退回／人退回）MUST 一并记录，只作参考。

#### Scenario: 样本不够

- WHEN AI 判 pass 且人有判断的字少于最小样本（默认 20）
- THEN 汇总表把 pass 标为「未展示（样本 N ＜ 20）」，不展示为可优先人工复看

#### Scenario: 准确率未达标

- WHEN 样本够数而准确率低于下限（默认 0.8）
- THEN 汇总表只列出 fail 与 unsure 的字，pass 的字标注「未展示（准确率 x ＜ 0.8）」，并列出被放过的坏字

#### Scenario: 校准达标

- WHEN 样本够数且准确率不低于下限
- THEN 汇总表可以把 pass 的字标为可优先人工复看，人工验收仍由人完成

#### Scenario: 人验收的字也是样本

- WHEN 某字 AI 判 pass，人在当前候选上按了验收
- THEN 该字计入准确率的分子，不因已验收而离开校准

#### Scenario: 判断对象对不上

- WHEN 人的判断所对的图与当前候选不同（图已变），或旧记录只有中线指纹、切法是否变过不明
- THEN 该判断不进四格表，分别计为「图已变」与「仅中线未变待确认」

### Requirement: 汇总表

预审结束 MUST 输出汇总表，每行含字、机器状态（候选 status 与 reasons）、AI 整字判定、错笔清单、记录与当前候选的关系（同一份候选／图未变／图已变／切分是否变过不明）；排序为 fail 在前、unsure 其次、pass 最后；未审与过期字必须在表中可见并注明原因。

#### Scenario: 混合批次

- WHEN 一批含 fail、unsure、pass 与因候选过期而未审的字
- THEN 汇总表按 fail、unsure、pass 顺序列出，过期字单列并注明原因（图已变，或旧记录没有产物指纹）
