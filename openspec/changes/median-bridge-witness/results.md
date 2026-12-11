# results

实施记录（OpenSpec median-bridge-witness，2026-12-10）。

## 1. 模块：剖面与见证（`app/lib/bridges/outline-median.mjs`，`node --test app/test/region-bulge-witness.test.mjs`）

- `outlineMedianForStroke` 返回 `{line, reason, profile, witness}`：剖面带每条腿的有效测站（位置、法向、两侧边点、是否在续段里）、端帽长度、最终中线；`regionBulgeWitness(profile)` 给 `{bulges, short, band, hot}`，随同一缓存键缓存（同参两次调用逐字节相同）。
- 见证的量（design D1 落地）：以**产物中线**为参考量两侧半宽（一侧鼓出时中线不跟着走，用测站中点会循环）；「笔身内部」＝从两端起两侧半宽都相对本站基线回到 1.3 倍以内的第一站再留 1.0 笔宽，续段跨度与端帽链全长也作下限（撇、点的起笔头是斜面，端帽链长 110，半长留边不够——月 第 1 笔曾因此在头的回落段误报）；基线：直线腿取中位、曲线腿取前后各 10% 测站的运行中位（提 根部渐宽，全局中位在根部永远「没收住」——资 第 2 笔的鼓包曾被划到内部之外）；鼓包＝某一侧超过 1.6 倍、且在内部范围结束前回落到 1.3 倍以内；钩腿整条是交接块，不量、记明。
- 绿（`app/test/fixtures/lv-7eff-candidate-18ad9851.json`，自动路径 rev 18ad9851，`machine_pass`，桥 O–B 与 B–F）：第 6 笔横恰一处鼓包——腿 1、s=50%、下侧、半宽 37、笔身 15、面积 607；第 5 笔横、第 11 笔捺不报；第 7 笔竖钩的钩腿记「钩腿」；右端衬线三角（s=81–100% 截面宽升到 88）不报。练 1 撇折、练 6 横折钩、紫 6 竖弯钩、练 7 撇不报；在 绿 第 5 笔下缘贴一块向下 22、宽 80 的三角就报（下侧、半宽 ≥33）。
- 8/8 通过；回归用例（已验收字群）41 秒，与现有重测试同量级。

## 2. 校准（`node scripts/production/check-region-bulge.mjs --sample 300 --out data/tmp/region-bulge-20261210.json`）

| 集合 | 字／笔 | 模块算不出中线 | 短腿 | 单腿鼓包 | 折笔腿鼓包 |
|---|---|---|---|---|---|
| 刷新过中线的已验收字（`data/reviews` 带 `median_refresh`） | 273／2681 | 0（0.00%） | 笔身内部测站不足 601、钩腿 214、有效测站不足 79 | **1 处／1 字**（资 第 2 笔提） | 0 |
| `data/auto` 抽样（每 27 个取 1） | 300／3335 | 25（0.75%）：长度比 17、退化 5、上游解析 2、像素覆盖 1 | 601／208／91 | 56 处／45 字（15%） | 15 处／12 字（4%） |

- 采用的阈值与留边（即代码常量，未改）：BULGE_RATIO 1.6、BULGE_SETTLE 1.3、BULGE_WINDOW 0.10、BULGE_MARGIN 1.0 笔宽、端帽按链全长、BULGE_MIN_STATIONS 8、BULGE_MIN_AREA 40。已验收字上单腿命中除 资 外为零，折笔腿为零。
- 资 第 2 笔提（已验收）：左缘中段向左横伸一根约 70×35 的刺（s=27–29%，左侧半宽 95–100 对笔身 30，模块自己也把这三站标成并笔块）——不是邻笔的墨，是切口留在轮廓里的毛刺（起笔定法只去掉中线上的同类刺，区域仍带着）。已验收产物的轮廓缺陷，报出来是对的；记入遗留，待人工复看 资。**更正（见第 8 节与 SCRIPT-ISSUES 的回填）**：那不是毛刺，是宋体提根部合法的顿笔长瓣，旧中线没进瓣才在一侧凸出来；main 的 D17 把中线改进瓣后不再报，无需复看 资。见证命中不等于桥错，也可能是有意不进某段的中线留下的合法加宽。
- `data/auto` 抽样的头部命中逐个看过图：蒇 2 竖（交叉带整个归竖，上下两侧）、漭 4 横（含竖的交叉块）、𬭊 7 竖（挂着撇的上半截）、岑 3 竖（末端上方 56 对 20 的楔形）、巍 14 横折（横腿下方一块）、𫘧 6 横（下面挂着竖的顶）——都是 `needs_review` 候选，红区都是交叉块或邻笔整块归错，与 绿 同类。候选 15% 的单腿命中率是自动候选里真实桥错的比例，不是误报。
- 模块算不出中线的比例 0.75%（候选）／0（已验收）：「证据不足进人工队列」不会成灾（design D4 的风险），按规格保留。

## 3. 判定改造（`app/lib/bridges/stroke-review.mjs`、`acceptance-judgment.mjs`，`node --test app/test/acceptance-judgment.test.mjs`）

- `strokeReview` 只按参考形状给可疑笔：强不一致（余弦 < .5、长度比 > 3、散布 > 160、形状差 > 120 且偏移 > 200）进 suspect；弱不一致原先只是把覆盖阈值从 12500 降到 10000，阈值没了就一起删。`judgeAcceptance` 删 `uncovered`／`tau`／`exceeds`／`limit`，`requires_review = suspect.length > 0 || missing.length > 0`，判据版本 `2026-12-10.1`；`BLOCKING` 加 `region_bulge`。
- 候选的 `stroke_witness` 进判定：单腿笔名（不含折／钩／弯／横撇／撇点）的鼓包阻断 `region_bulge`，折笔腿的鼓包只进 `suspect_strokes`（说明带「折笔腿，待定标」），模块算不出中线的笔 `missing.push('witness')`、进 `stroke_checks`（规则「见证证据不足」、笔号与原因）；`stroke_playback_review` 仍是「需播放复核」的通用软标记。开关关闭时没有 `stroke_witness`，不判也不记。
- `applyReviewGate` 判定前按当前轮廓重算 `stroke_witness`（`strokeWitnessFor`，缓存命中零成本）：`/api/check` 的拓扑修复与 `/api/repair` 改了区域，生成时算的会过期——往存档候选里塞一个证据不足会被重算覆盖，production-api 的「证据缺口不落盘」改用 `log: null` 演练，见证不足的逻辑由单元测试覆盖。`candidates.mjs` 的 `invalidAutomatic` 加 `region_bulge`；`stroke-prior.mjs` 的 clean 判定去掉 uncovered 一句；`measure.mjs` 的 `measurementDiff` 删 `>10000`／`>12500` 两项（见证只在服务端算，页面不重算）。
- 验证：绿 → `needs_review`、`blocking` 含 `region_bulge`、`canApprove` 为假，说明「第 6 笔区域鼓包：腿 1 50% 处下侧半宽 37，笔身 15」；剖面干净而 `median_uncovered_px` 20000 → `machine_pass`；只有折笔腿鼓包 → `suspect_strokes` 含该笔、无阻断、reasons 只有 `stroke_playback_review`、`canApprove` 为真；一笔 `insufficient` → `missing_evidence` 为 `['witness']`。6/6。

## 4. 复判、刷新与脚本

- `rejudge.mjs`：删掉浏览器补测覆盖面积那一段与 `--no-browser`，不再起浏览器；见证按产物自己的轮廓与中线算（`strokeWitnessFor`），应用的说明附「区域鼓包：第 n 笔…」；汇总里 `review_by_signal.uncovered` 改为 `bulge`。`rejudge.test.mjs` 的 亿 原先靠覆盖面积超限进复看，新判据下干净了，改与 旧 一样把它的人工确认记录改回「需复核」演练跳过；4/4。
- `refresh-accepted-medians.mjs`：删播放覆盖门禁与 `--allow-playback-over`，候选写 `stroke_witness`，报告每字 `bulges`（只报告、不据此保留——刷新只换中线，鼓包是刷新前就有的）；`median_refresh` 记 `bulges` 数。273 字预演：可更新 4、保留 0、跳过 269（存档候选与冻结产物不一致，既有状态），`data/tmp/refresh-medians-witness-dryrun-20261210.json`。
- 其余引用逐个处理：`check-review-gates`、`freeze-miscut-samples`（覆盖面积只作诊断打印／记录，`strokeReview` 四参）、`select-batch`（playback 信号改按区域鼓包检查与软标记）、`check-stroke-geometry`、`verify-batch`（打印 `bulges` 数）、`charlist-flags`、`stroke-junction-validation/lib.mjs`（`replayGate` 传 `stroke_witness`）。`rg 'uncovered|\.limit\b'` 只剩诊断量 `median_uncovered_px`／`uncoveredByMedians` 的实现、注释与无关脚本。

## 5. 页面（`app/web/src/`）

- `labels` 补 `region_bulge`（区域鼓包（中线解释不了的墨））与 `median_undercovered`（中线覆盖不足，原先显示裸码）；`approvalReason` 在复看分支渲染全部 `stroke_checks`（「第 n 笔规则：说明」）、证据缺项译成中文，阻断分支也列出逐笔检查的笔号与度量；删「加粗中线未覆盖 N 像素（上限 M）」。
- `StrokePlayer` 的加粗层改为逐笔宽度带（测站 `outer` 顺序接 `inner` 逆序的多边形，鼓包处裁平到笔身 1.3 倍、超出的那块涂红），没有带的笔退回固定 80 宽；复选框「显示宽度带（区域鼓包见证：带外的墨是中线解释不了的）」。带与热区不进候选：服务端在 `/api/character`、`/api/generate`、`/api/check`、`/api/repair` 的响应里附 `witness_bands`（`witnessBandsFor`，缓存）。
- 无头浏览器核对（隔离服务、种入 绿 的夹具候选与新判定）：状态行「需要修复 · 待人工审查：区域鼓包（中线解释不了的墨）、…」、「验收通过」禁用、说明含「第 6 笔」「下侧半宽 37」「笔身 15」；勾宽度带后 11 条带多边形、唯一的热区（20 点）落在第 6 笔横下侧那个三角上；无页面错误。`pnpm -C app/web build` 通过（`tsc --noEmit` 的 7 处报错都是既有的，不在改动行）；`dist` 重建。

## 6. 测试

- `pnpm test`：286 个用例过 281。4 个未过的都不是本 change 引入的（干净树上 `git stash` 后同样失败）：`nested-operand-templates` 清单用例读工作区里未提交的纟部审查记录（合并时即如此）；`operand-scope` 膨、`rejected-splits` 牌 读 `data/auto`、`data/bridges` 里指向 main 活动数据的符号链接（牌 的人工草稿端点顺序在 main 里被重新保存过）；`stroke-prior` 装载用例的末句断言 `DEFAULT_ROOT.endsWith('/makemeasongti/')` 写死主检出目录名，在 `.worktrees/dev` 必败。`glyph-regeneration` 的验收保护改用 郓：炘 的隔离生成候选（无模板走 skeleton_guided_bridge）第 3 笔火的撇区域是整条左栏加一块脱开的楔子，见证抓到了接缝处那一块（107 单位²），按设计不可验收——旧门禁对它完全失明。
- `pnpm test:templates`：`component-roundtrip`、`production.test` 通过；`check-transfer-targets` 22 处中线不符——干净树上同样 22 处（已验收产物与重生成的目标不一致，既有），与本 change 无关。
- `region-bulge-witness.test.mjs` 8/8（见第 1 节）。

## 7. 历史复判预演（只读，`data/tmp/rejudge-witness-20261210.jsonl` 与 `.summary.json`）

- 冻结清单 2175 个自动落盘记录：新判 2135（缺产物 40）→ 仍通过 1684、需复核 327、证据不足 124；人工确认过的 444 单列。需复核构成：阻断 261（`region_bulge` 258）、可疑笔 327、区域鼓包 279；证据不足缺项 log 120、geometry 120（存档候选与冻结产物对不上，既有）、witness 5、reference_or_guide 1。
- `--apply` 会改写 **299** 条未经人工确认的记录：268 条复看（其中 **225 条只因区域鼓包**）＋ 31 条证据不足。与 11-25 旧判据复判比：pass→review 188（见证新抓）、review→pass 349（原先只因覆盖面积超限进复看的放行了）、不变 1474。
- **已应用**（`--apply data/tmp/rejudge-witness-20261210.jsonl --log scripts/production/rejudge-apply-20261210.jsonl`）：改写 **225**、跳过 226（人工确认 88、已应用或已变更 138——冻结清单是 11-25 的静态名单，其中 57 条未确认的早在 11-25 那次 apply 就已降级，本次按设计跳过）。对账：`data/reviews` 恰好 225 个文件变动，1256 条人工确认过的记录哈希零变动；225 条现在都是 `needs_review`，说明含区域鼓包的 202 条、只因可疑笔 10 条、证据不足 13 条。`node scripts/production/status.mjs` 重建索引无错（automatic_pass 3054、needs_review 340）；`assemble`／`validate`（0 问题）／`export-site-manifest` 重导出：站点清单 3996 → **3771** 字（tier1 −111、tier2 −98、tier3 −16）。
- 半宽最大的鼓包全是 扌 的竖钩竖腿（扯 扮 抃 抗 …左侧 170–187 对笔身 32）：按规格是折笔笔名先进软档，但同样进复看；校准后可考虑改硬。
- 回滚：`node scripts/production/rejudge.mjs --rollback scripts/production/rejudge-apply-20261210.jsonl` 逐条恢复 225 条记录，再 `status.mjs` 与导出链；代码回滚 `OUTLINE_MEDIANS=off`（旧行为：无见证，且并集门禁已删——没有任何播放门禁）或 git。

## 8. 与 main 合并（2026-12-10）

main 在 d93e7958 之后是 recompute-medians-from-outline 的 D14–D17（捺脚、起笔定法、折笔首腿与折角外尖角刺、提的起笔瓣）与两组重刷。冲突：`outline-median.mjs`（本侧的 `profile`／`witness`／BULGE_* 并入 main 的版本，返回值取并集）、8 条审查记录（取 main 刷新后的哈希与中线；本侧当时的「证据不足」是工作区里存档候选与冻结产物对不上，合并后复判 8 字全过）。合并后核对：

- `check-region-bulge.mjs`：273 刷新字单腿鼓包 0、折笔腿 0（第 2 节里 资 第 2 笔提根部的刺：main 的 D17 把提的起笔瓣当插入段、提腿从根部起量，那几站落在交界留边里，不再报）；`data/auto` 抽样单腿 38 处／29 字。
- 两组用本侧的刷新脚本重刷：中线不变、鼓包 0、候选带上 `stroke_witness`。
- 历史复判预演（冻结清单 2175，新判 2135）：仍通过 1947、需复核 161、证据不足 27；`--apply --dry-run` 改写 0 条（176 条已应用或已变更、12 条人工确认）——本侧已应用的 225 条在合并后的状态下不需要增减。
- `pnpm test` 开关两种状态 286/286（本侧两条见证用例原先只在开关开启时成立，改为按开关分档）；`test:templates` 仍卡在 `check-transfer-targets` 的 22 处（当时归因为 则 未刷新、全量刷新后消失——**更正见第 10 节**：是比较口径的问题，全量刷新后反而全红；已修），3.7 仍不勾。assemble 3779、validate 0，站点清单 3779 字。

## 9. 横收笔的鳞曾被误报（2026-12-10，recompute-medians-from-outline D20 之后，design D10）

缎 第 6 笔横的中线改成直线之后，见证把 绽 9、缴 14 报成区域鼓包；当时误判为「竖的下端留在横的区域里」的切口缺陷，冻结清单复判新转 14 条未经人工确认的自动记录（12 条单腿横的 `region_bulge`：颅 趾 钕 陛 偕 铿 腚 碇 锨 龊 镤 鞮；2 条横钩的折笔腿鼓包：暝 6、樘 9）并已 `--apply`（`scripts/production/rejudge-apply-d20-20261210.jsonl`）。逐个把字体原样叠在逐笔区域边界上核对（`~/Repositories/tmp/median-turn-exp/out/d20/font-a.png`、`font-b.png`）：全是对应横自己收笔的鳞，没有别笔的墨——误报，`--rollback` 同一日志全部恢复。

原因与修订（design D10）：直线腿的应有半宽取了全体中位，短横的鳞占到六成测站时中位被抬高一倍多，衬线在末端前回到基线以内就被当成「在笔身内部回落」；横钩横腿接钩处的鳞在交界前回落，被报进可疑笔；候选 `reasons` 里残留的 `region_bulge` 在判定输入里被当成阻断、判定结果又写回 reasons，一次命中永远洗不掉（绽、缴 的存档候选曾因此停在 needs_review，重跑判定后恢复）。

标定：刷新过的 273 字单腿鼓包 2 → 0、折笔腿 0；`data/auto` 抽样 300 字 64 处／48 字 → 33 处／28 字，不再报的 31 处全在腿的两头三成以内（横收笔的鳞、竖的起笔头、折角的肩），新报 0。复判预演（`data/tmp/rejudge-d20-20261210.jsonl`）相对第 8 节：通过→非通过 0 条、非通过→通过 6 条（刨 叱 陇 狍 炝 龀），`--apply --dry-run` 改写 0 条；那 6 条的复看记录带 rejudged 标记，重新生成并通过当前判据后会再次自动落盘。`region-bulge-witness.test.mjs` 加两条用例（横收笔的鳞不报：绽 9、暝 6；残留的 region_bulge 不自带阻断），`pnpm test` 开关两种状态 288/288。站点清单 3779 字不变；`status.mjs`：machine_pass 3444、needs_review 341、stale 4346。

全量刷新试跑（recompute-medians-from-outline results 16，已回滚）时全量跑过见证：刷新过的 3472 字里单腿鼓包只有 资 2 和另外 4 处（冷 2、渐 3、漂 3、藻 6 的提根部一根约 75×35 的刺，字体里没有墨，同 资 2），已列入 `KNOWN_CUT_DEFECTS`；已验收字群的用例改成等距抽约 300 字。

## 10. check-transfer-targets 的两处比较口径（2026-12-10，dev → main 合并时查清）

- 第 8 节把 `test:templates` 第三步的 22 处归因为「则 未刷新、全量刷新后消失」，不对。刷了 则 一处没少；用 财 败 账 逐个验证：迁移来的模板中线（则 的中线经几何变换）≠ 刷新后产物存的中线，模板中线按轮廓规则在产物自己的轮廓上重量一遍后与存的中线逐点相同（最大点距 0.0）。根因是第 62 行拿「变换来的模板中线」比「按自己轮廓量出来的中线」——贝部 49 字刷新起就不成立，全量刷新后 48 个有人工确认记录的目标会全红。修法：产物刷新过（验收记录带 `median_refresh`）就按同一规则重量过再比，按数据判不按开关；坐标层把 `-0` 归成 `+0`（落盘的 JSON 表示不了 `-0`，赂 赐 只差这一个零）。
- 剩下 赡 红在第 61 行的轮廓字符串比较：候选经过迁移边界修复（`pixel_boundary_correction`，缺失 5／溢出 2 时补像素）后重新矢量化，第 3、4 笔路径字符串不同、1024 栅格上 0 像素差。改为逐笔栅格化到 1024 要求 0 像素差（钅 模板按 `slots` 配对）。三组 149/149、32/32、266/266，`test:templates` 前三步绿。
- 第四步 `audit-templates --regression`（之前从没被走到过）跑 115 分钟：「基线之外的差异 844」——横折 233、整体到局部 225、派生 387、局部到整体 69、derived／spliced 整字 18、拼接 3；类型为轮廓或有向中线不同 625、未采用来源 594、笔数不符 188。基线文件 `template-audit-baseline.json` 上次更新是 11-25，之后换整套轮廓中线（D1–D19）与多批重刷都没重新基线化，全是生成层差异，本 change 不碰这些；重置基线要逐条归因（`--update-baseline`），是模板域的独立工作。3.7 仍不勾：`pnpm test` 在 main 286/286、在 `.worktrees/dev` 280/286（5 个环境相关的既有失败），`test:templates` 卡第四步。
- 合并冲突只在 `region-bulge-witness.test.mjs`：main 侧加了第 ⑥ 条（横收笔的鳞不报）与 `KNOWN_CUT_DEFECTS`（冷 2、渐 3、漂 3、藻 6 的提：区域里有、字体里没有墨的刺，全量刷新后出现，叠字体核对过），dev 侧去掉了「资 除外」。取 main 的结构，把 资 从排除表摘出（它是字体里有墨的起笔瓣，D17 后不报）；当前数据上单腿命中为无，10/10。

## 11. 3.7 的第二次尝试（2026-12-12 凌晨，全量重建之后）

全量重建（recompute-medians-from-outline 第 22 节）之后跑 3.7：

- `pnpm test`：356/361，5 条未过：两条是随全量刷新失效的测试本身（清单同步、按需刷新接口，已修，recompute 提交 0bf43f5da），三条是「默认路径逐笔复现已验收产物」的钉——生成的先验取自已验收产物的中线，全量换中线后先验变了（recompute 任务 7.7，待用户定办法）。
- `pnpm test:templates` 前三步：`component-roundtrip` 红（煮 两条，同一原因）、`production.test` 红（鲍）、`check-transfer-targets` 三组全过（149/149、32/32、266/266——它把刷新过的产物按当前规则重量再比，这次刷齐了）。
- 第四步 `audit-templates --regression`（全量重建后重跑）：「基线之外的差异 875」（12-10 那次是 844），耗时 1 小时 46 分。按类别：派生 435、横折（无人工模板）239、整体到局部 192、局部到整体 74、derived／spliced 整字 18、拼接 2、derived_component 索引 1；按类型（一条可含多类）：轮廓或有向中线不同 626、未采用来源 326、笔数不符 140。与 12-10 比：未采用来源 594 → 326、笔数不符 188 → 140（模板中线改成按轮廓现量、以及全量重刷后产物与生成的中线对上了），轮廓或有向中线不同持平（625 → 626），派生 387 → 435。首批横折逐笔 16/16、人工草稿复现 4/4 仍过。日志在 `data/tmp/full-rebuild-20261212/audit-regression.log`。

所以没有 `--update-baseline`：基线之外的大头正是上面那类先验漂移，重置基线等于把一个没定的设计问题记成「已知差异」。3.7 等 7.7 定了再做。
