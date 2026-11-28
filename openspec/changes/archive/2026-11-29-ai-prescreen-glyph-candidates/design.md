# Design

## Context

动机见 proposal.md「Why」。与实现相关的现状：

- 看图的是 agent 自己（多模态），不是外部服务；每字一张图、一张表，上下文成本按批控制。
- `render.mjs` 已把候选渲染成 1024px SVG（原始轮廓浅灰、区域按笔号着色、桥红色、中线带起止与笔号），`candidateSvg()` 与 `svgToPng()` 可复用；`crop.mjs` 只裁像素。
- `lib.mjs` 的 `colors` 是 16 色循环，第 17 笔起撞色（麟 23 笔、鳞 20 笔）。
- 人工记录 `data/reviews/<hex>.json` 由 `/api/review` 独占写入，`decision` 只允许 `reviewed_pass|needs_review|skipped`；`accepted()`（candidates.mjs）与 `canApprove`（review-policy.mjs）只看这些字段与 `glyph_sha256`。
- 状态索引 `data/auto-status.json`（schema 2）是派生视图：`rowFor()` 在 `app/server/status-index.mjs`，`scripts/production/status.mjs` 可从原始文件重建；写路径同步维护对应行。
- 本轮修字沉淀的字表工具在 `/tmp/gsc/`（`status.mjs` 回读、`review.mjs` 标记表、`uncovered.mjs` 未覆盖像素、`missing.mjs` 无主像素），尚未入库。

## Goals / Non-Goals

- 目标：把「渲染 → 自动取放大窗 → 一张审图页 → 逐笔结论 → 记录 → 汇总表」做成可重复、可续跑、可回查的 skill；记录与人工字段严格隔离；`pass` 的可信度用校准度量而不是假设。
- 非目标：不做页面徽标／排序；不替代人工验收；不在本 change 内对 `pending` 全量跑；不追求把 `read.mjs` 的规则判据搬进视觉提示词（两者是互补的读者）。

## Decisions

### D1. agent 驱动、脚本分段（prepare / write），不做单一脚本

脚本负责确定性的部分（回读与重建、渲染、取窗、拼页、打印表、写记录、刷索引），agent 负责 `read` 审图页并给出逐笔 JSON。
备选「一个脚本跑完」需要外部视觉 API，与现状（无 key、模型即 agent）不符；备选「全部由 agent 手工操作」不可重复、无法续跑。

### D2. 记录放 `data/reviews/<hex>.json` 的新字段 `ai_prescreen`，而不是新文件或新 `decision` 值

- 新 `decision` 值会被 `/api/review` 的白名单拒绝，且会进入 `accepted()`／`reviewable` 过滤的判定路径，等于改人工验收语义。
- 单独文件（如 `data/ai-reviews/`）多一处事实源，重建、归档、迁移都要另管。
- 同文件新字段：`/api/review` 写入时用 `{...existingReview, ...}` 合并，会保留未知字段（`confirmed_` 的写法已如此），无需改服务端写入路径；读取侧只需 `rowFor()` 多读一个字段。

记录结构：`{verdict, per_stroke:[{stroke, name, verdict, issue}], model, at, revision, glyph_sha256, product_sha256}`；`revision`/`glyph_sha256` 与人工记录同义。有效性见 D8：revision 相同或产物指纹相同都算有效，图变了才过期。

### D3. 审图页＝同一 SVG 的多视图网格，不裁像素

用 `candidateSvg()` 生成一次 SVG，放进一个 HTML 页面：左侧全字 1024，右侧 4–6 个固定尺寸的窗，每个窗用 CSS `transform: scale(k) translate(-x,-y)` 显示同一 SVG 的局部并叠加标题「笔 a × 笔 b @(x,y)」；`svgToPng` 截整页。比 `crop.mjs` 裁像素少一次渲染、不丢矢量精度，窗数与缩放可配置。
备选：分别渲染各窗再拼图（多 N 次渲染，且需要自己合成）。

### D4. 放大窗按桥端点聚簇自动取，而非按部件包围盒

这一批看错过的位置全在交叉／接点（磨 的横竖交叉带、鳞 的米交叉、锅 的口部）。取法：把候选桥的两端点按 60px 距离聚簇，每簇包围盒外扩 40px，按簇内桥数与面积排序取前 N；至少覆盖：交叉矩形（4 端点）、T 口（2 端点）、三桥顶点。部件包围盒作为兜底（无桥的部件出一个窗）。

### D5. 校准门是数据，不是开关：看准确率，不看漏检率

门要回答的是「看到 AI 判 pass，能不能信」，能回答它的只有准确率＝（AI 判 pass 且人验收）／（AI 判 pass 且人有判断）。原先的口径是「人退回过的字里 AI 放过了几个」（漏检率），只看被退回的那堆字：人一按 y 字就离开集合，AI 判对多少好字都记不到功劳，只会奖励一个几乎不放行的胆小 AI。

校准＝人对当前这张图给过的判断（y＝`reviewed_pass`，n＝人工写入的 `needs_review`；自动落盘、机器复判、跳过不算）× AI 对同一张图的判定（判断对象见 D8），四格各数多少：tp 判对、fp 放过坏字、fn 太严、tn 拦对。门＝准确率不低于下限（初值 0.8，可配置）且样本（tp＋fp）不少于最小值（初值 20，可配置）；否则 pass 不展示并注明原因。漏检率、fail／unsure 里人按 y 的比例一并记录，只作参考。结果写进本 change 的 `results.md`；上限与最小样本不写进规格，由 results 记录并随批次调整。

2026-11-28 第一批数据（`results.md` 7.2、8、9）：按旧口径 112 条退回全在旧图上，比例 0.607 没有意义；按四格表，当天只有 4 条「AI pass 且人 y」、0 条放过，样本不够，门是「未展示（样本 4 ＜ 20）」。

### D8. 判断对象按产物，不按 revision

一条判断（AI 的、人的）说的是判字时看到的那张图：glyph（轮廓与中线）＋bridges（切法）＋order（笔序）＋reversed（方向），四样一起做指纹 `product_sha256`。revision 是候选的身份证号，算法哈希、字表版本、模板都进了它，任何一样变了号码就变，图却常常没变。

- 有效性（`app/lib/ai-prescreen.mjs`，不在算法哈希清单里）：revision 相同 → 有效；revision 不同、产物指纹相同 → 仍有效（汇总表标「图未变」）；产物不同 → 过期。没有产物指纹的旧记录只认 revision。
- 人工记录由服务端在 `/api/review` 与自动落盘两条路径写入 `product_sha256`；验收仍按 revision 绑定（`accepted()` 不变）。
- 校准按同一口径：人的退回只在判断对象仍是当前候选时才算数（D5）。
- `--write` 仍按 revision 拒写：出图与写回之间候选变了，宁可重审。
- 旧记录回填一次：记录还绑在当前候选上时，把当前候选的产物指纹写进记录（AI 记录与人工记录都回填；不在当前候选上的旧记录无从得知当时的切法，不回填）。

### D6. 调色板与编号

`candidateSvg()` 增加可选的宽调色板（≥24 色区分度优先）与区域编号叠加（区域质心处标 `r7`），审图页默认启用；`render.mjs` 的默认输出不变，避免影响现有读图习惯与文档里的颜色描述。

### D7. `/tmp/gsc` 工具入库

`status.mjs`→`charlist-status.mjs`、`review.mjs`→`charlist-flags.mjs`、`uncovered.mjs`→`uncovered.mjs`、`missing.mjs`→`missing-ink.mjs`，统一走 `lib.mjs` 的 `parseArgs`/`read`/`candidates`，输入统一为「字串或 @文件」（与 D1 的 skill 参数一致）。

## Risks / Trade-offs

- [agent 看图在整图上会漏细节（锅 鳞 都在放大后才发现）] → D3/D4 的多窗审图页；表格里同时给 `read.mjs` 的强判据作为对照；skill 规定 wrong 必须能在放大窗里指出位置。
- [AI 判 pass 的字被当成已验收] → D2 隔离 + 规格「不改人工验收字段」+ 校准门；`accepted()` 不变，页面与脚本都没有把 `ai_prescreen.verdict` 当验收的路径。
- [上下文成本] → 幂等跳过 + 按批（skill 默认每批 ≤20 字，`--prepare` 可指定 `--limit`）。
- [候选在准备与写入之间被重建] → `--write` 校验 `revision`/`glyph_sha256` 与当前一致，不一致则拒写该字并标「候选已变化，请重审」。
- [`/api/review` 写入是否会丢掉 `ai_prescreen`] → 实现时用现有合并写法验证；任务里含回归用例（写入人工记录后 `ai_prescreen` 仍在）。
- [调色板改动影响现有渲染脚本输出] → 作为 `candidateSvg` 的可选项，默认行为不变；现有测试不受影响。
- [算法哈希一变，全部预审记录与人工退回标签作废，校准门永远攒不够样本] → D8：记录带产物指纹，有效性、校准都按判断对象算；有效性逻辑放在不进算法哈希的模块里。
- [产物指纹漏掉判字人看到的东西，把已不对的判断当成有效] → 指纹覆盖页面画的全部四样（glyph、bridges、order、reversed）；机器状态、几何指标不是判字人看的图，不进指纹。

## Migration Plan

1. 入库 `/tmp/gsc` 工具与 `ai-screen.mjs`（纯新增，不改现有脚本行为）。
2. `rowFor()` 增加 `ai` 字段与 `scripts/production/status.mjs` 重建支持；旧索引文件缺该字段时视为无记录。
3. 校准批次：在 156 个人工退回字上跑，写 `results.md`；根据结果决定 `pass` 是否展示。
4. 回滚：删除 `ai_prescreen` 字段与 `rows[字].ai` 即可；人工记录多出的 `product_sha256` 是元数据，可留可删。
5. D8 落地时一次性回填 `product_sha256`（脚本一次性运行，逻辑见 D8 末条）。

## Open Questions

- 校准的准确率下限与最小样本（2026-11-28 用户定为 0.8／20；随批次可调，`--calibration-threshold`／`--min-sample`）。
- 每批字数上限的默认值（建议 20，视实际上下文占用调整）。
