# Design

## Context

动机见 proposal.md「Why」。与方案相关的现状：

- 并集门禁的实现：`stroke-review.mjs` 按参考形状给出可疑笔并按 `consistent` 取 12500／10000 的 `limit`；`acceptance-judgment.mjs` 的 `judgeAcceptance` 取 `tau = uncovered ?? geometry.median_uncovered_px`，`exceeds = tau > limit`，`requires_review = suspect.length > 0 || exceeds || missing.length > 0`，需要复看时给软标记 `stroke_playback_review`；`measure.mjs` 的 `measurementDiff` 比对 `> 10000`／`> 12500` 两侧；`refresh-accepted-medians.mjs` 按同一 `limit` 决定保留并用 `--allow-playback-over` 放行；`candidates.mjs` 的 `invalidAutomatic` 按 `stroke_playback_review`／`crossing_misassigned` 否定未确认的自动落盘。度量本身在 `geometry.js` 与 `raster-node.mjs` 的 `uncoveredByMedians`（80 宽、起收端顺延 50，页面 `StrokePlayer` 的加粗层没有顺延）。
- 模块的数据流：`outlineMedian()` 返回 `{points, notes, caps, legs, skeleton, grid, dist}`，其中 `legs` 只是摘要（from／to／len／valid／stationCount／拟合直线），逐站带两侧边点 `outer`／`inner` 的 `leg.stations` 是局部变量；`outlineMedianForStroke()` 经 `measureWithGate()` 只返回 `{line, reason}`，按「笔名＋路径＋旧中线长度」缓存。`generate.mjs` 的 `outlineMedianPass` 在定稿处逐笔调用它，候选只记 `median_notes`；`legs` 的唯一消费方是中线画板的参考层。
- 判定的结构：`strokeGeometryReview`、`undercoveredMedianChecks`、接缝检查都产出 `stroke_checks[{stroke, rule, detail}]`，命中笔号并入 `suspect_strokes`，高置信的进 `BLOCKING`（如 `median_undercovered`）；`canApprove`（页面）与 `candidates.mjs` 都按 reasons 里只有软标记来放行人工验收。页面 `approvalReason` 渲染 `uncovered`／`limit`，不渲染 `stroke_checks`；`labels` 没有 `median_undercovered`。
- 已验收字群：`data/reviews` 里带 `median_refresh` 的 273 字是按轮廓量过中线的产物，`data/reviewed` 其余仍是追踪中线。探索时用垂直射线近似量的结果：单腿笔名中段鼓包 0 例（4 个粗短横的命中在 s≥75% 的右端衬线起点）；折笔在锐角折处射线穿进邻腿，76% 的字误报——按腿量必须用模块的腿边界。
- 绿 的候选（`data/auto/7eff.json`，`machine_pass`）：桥 O(606.2,461.8)–B(669.7,439.3)、B–F(679.9,461.8)，第 6 笔横的区域含 O 点，第 7 笔竖钩的顶边是 B→O 斜线；第 6 笔沿中线的下侧半宽 15 | 23 30 37 | 15（s＝44／47／50／53%），笔身 16，约 193 像素；uncovered 4754。

## Goals / Non-Goals

**Goals:**
- 见证替换并集门禁：绿 这一级归属错被阻断，剖面干净的字不论 uncovered 多少都放行。
- 单腿笔名零误报（273 字已验证），折笔腿按模块的腿边界与端帽范围量，命中先进复看。
- 见证在生成时算一次、随候选存，判定、复判、刷新脚本、页面都只读同一份结果；页面能指出哪一笔、哪一侧、多宽。
- 旧记录不批量改写；复判按新判据。

**Non-Goals:**
- 不修桥搜索（pinch 点偏好的根因）；不抓切走方；不删 `median_uncovered_px` 的计算；不改按参考中线的形状比对与 `median_undercovered`。

## Decisions

**D1 见证的量：逐腿、笔身内部、单侧半宽相对「本腿应有宽度」的升起又回落。**
每条腿取模块的有效测站，去掉端帽范围内的站与腿交界两侧各一个笔宽的站。「应有宽度」按腿型取：直线腿（模块拟合出 `leg.line` 的）取全腿有效测站宽度的中位数——一个不到半个腿长的鼓包夺不走中位数；曲线腿（撇、捺等平滑收尖）取该站前后各 10% 腿长的运行中位。单侧半宽 = 测站中点到该侧边点（`outer`／`inner`）的距离。鼓包：某一侧半宽 > 1.6 × 应有宽度，且在腿结束前回落到 1.3 × 以内；面积 ≈ 超出量 × 测站间距之和。直线腿用全局中位、曲线腿用运行中位，是因为衬线只该在端帽里、收尖是单调的，而归属错的墨总是在笔身内部局部鼓出。
否决：固定宽度的带（80 宽比鼓包还肥，对归属不敏感）；按面积÷长度的有效宽度（衬线把它抬高，粗短横的三角仍漏）；逐笔「本笔墨迹对本笔带宽」的覆盖面积（局部宽度就是鼓包本身，循环）；与参考中线比（要有参考，且参考字同样带衬线）。

**D2 数据来源：`measureWithGate` 多返回 `profile`，见证函数放模块里，生成时算一次。**
`outlineMedianForStroke` 的返回从 `{line, reason}` 扩成 `{line, reason, profile}`：`profile = {legs: [{from, to, junction: [..], stations: [{p, w, outer, inner}]}], caps: [{side, C, V, len}]}`，取自现有的 `leg.stations` 与 `capsInfo`，随同 `line` 进同一缓存。`regionBulgeWitness(profile)` 与 `outlineMedian` 并列导出：腿的语义（端帽、交界、直线／曲线）都在模块内，判定不该重新推导。`outlineMedianPass` 对每笔调用并把结果写进候选的 `stroke_witness[k]`（`{bulges: [...]} `／`{insufficient: reason}`／开关关闭时 `null`），`judgeAcceptance`、`rejudge`、刷新脚本只读这个字段。
否决：在判定时重跑模块（定稿处已跑过，判定端可能没有模块——页面进程；成本翻倍）。

**D3 分档：单腿笔名命中进 `BLOCKING`（`region_bulge`），折笔腿命中进 `suspect_strokes`。**
`BLOCKING` 列表加 `region_bulge`；按笔名是否含折／钩／弯（及横撇、撇点）分档。单腿的 273 字零误报已验证；折笔腿在模块腿边界下的误报率还没量过（探索时的 76% 是射线近似的产物，不能作数），先用软档，303 字抽样定阈值后再把折笔改硬——那是改一处常量的事。`stroke_playback_review` 继续作为「需播放复核」的通用软标记，由 `requires_review` 驱动，不再由 uncovered 驱动；`canApprove` 与 `invalidAutomatic` 的逻辑因此不变，只需在后者加上 `region_bulge`。

**D4 无 profile 的笔记证据不足（`missing.push('witness')`），进人工队列。**
模块算不出中线（长度比、像素覆盖门禁未过）的笔沿用追踪中线，没有测站，见证对它是盲的；放行一个没验过的笔与现有「缺参考即证据不足」的口径不一致。`OUTLINE_MEDIANS=off` 时不产出见证、不记缺项——开关的语义是回到旧行为。风险见下。

**D5 并集门禁退场，度量留作诊断。**
删：`strokeReview` 的 `uncovered`／`limit`／`requires_review` 里的 `exceeds`；`judgeAcceptance` 的 `tau`／`exceeds`／返回里的 `uncovered`／`limit`；`measurementDiff` 的两项；刷新脚本的播放覆盖门禁与 `--allow-playback-over`（刷新只换中线、不动桥与区域，鼓包是刷新前就有的——脚本改为报告鼓包数，不据此保留）。留：`uncoveredByMedians` 两处与 `measure()` 的 `median_uncovered_px`，作为报告里的粗覆盖诊断列（栅格测试与冻结夹具 `raster-samples` 引用它；删除是无行为收益的翻动）。D8 的 +50 顺延随之为诊断口径的一部分。页面的「加粗中线未覆盖 N 像素（上限 M）」删去。

**D6 页面：标签补齐、渲染 `stroke_checks`、加粗层改画本笔宽度带。**
`labels` 加 `region_bulge: '区域鼓包（中线解释不了的墨）'`、`median_undercovered: '中线覆盖不足'`。`approvalReason` 在 `requires_review` 分支渲染全部 `stroke_checks` 的 `rule`＋`detail`（「第 6 笔 横：区域鼓包，中段 49% 处下侧半宽 35，笔身 16」），顺带补上 `median_undercovered` 只显示裸码的缺口。`StrokePlayer` 的加粗层从固定 80 宽改为逐笔的宽度带：多边形 = 测站 `outer` 点顺序 ＋ `inner` 点逆序，半透明叠加，带外的墨保持原色——与现在「未覆盖的墨保持原色」同一目视逻辑，但带宽是笔自己的。数据来自候选 `stroke_witness`／`profile`，页面不重算，所以 `measurementDiff` 不需要比对见证。

**D7 历史与复判。**
旧复审记录里的 `confirmed_warnings: ['stroke_playback_review']` 原样只读（既有约定：不批量改写旧文案）。`rejudge` 按新判据复判历史：自动落盘未确认且新判据下有鼓包的，复判为需复核；人工验收记录不动。`invalidAutomatic` 改为 reasons 含 `region_bulge` 时不认自动落盘。全量复判前先出预演报告（现有模式）。

**D8 测试与夹具。**
`app/test/fixtures/` 新增 绿 当前候选（照 `lin-9cde-candidate-*.json` 的做法带哈希命名）。`region-bulge-witness.test.mjs`：绿 第 6 笔一处鼓包（腿 1、约 49%、下侧、半宽 35、笔身 16），第 5、7 笔不报；均匀横（绿 5）与收尖撇不报；右端衬线不报；撇折（练 2）、横折钩（练 5）、竖弯钩在腿交界处不报、笔身内部的人工鼓包（在夹具轮廓上贴一块）照报；无 profile 记证据不足；开关关闭字段为空；缓存命中逐字节相同。回归：以 `data/reviews` 里带 `median_refresh` 的字为集，单腿笔名零命中（现有数据，0.3 秒）。现有按 uncovered／limit 写的断言逐个改：`acceptance-judgment`、`acceptance-with-prior`、`conventions`、`ren-shoulder-acceptance`、`rejudge`、`production-api`、`batch-shard`、`undercovered-medians`；`raster-node`、`geometry-boundary`、`median-outside` 若只引用诊断量则不动。

**D9 实施中修订（2026-12-10，apply 时发现）。** ① 带与热区不进候选：存进去要 8KB／字（data/auto 多 30MB+），候选只存判定用的 `{bulges, short}`／`{insufficient}`，页面叠加用的带与热区由服务端在 `/api/character`、`/api/generate`、`/api/check`、`/api/repair` 的响应里从缓存的剖面附上（`witnessBandsFor`）。② 见证在判定前按当前轮廓重算（`applyReviewGate` 调 `strokeWitnessFor`，缓存命中零成本）：`/api/check` 的拓扑修复与 `/api/repair` 改了区域，只在生成时算一次会过期。③ `strokeReview` 的弱不一致档（余弦 < cos30° 等）原先只是把覆盖阈值降到 10000，阈值删了它就没有后果，一起删；可疑笔只按强不一致档。④ 「笔身内部」的起点不靠固定留边，而是从两端起两侧半宽都相对本站基线（直线腿取中位、曲线腿取运行中位）回到 1.3 倍以内的第一站再留一个笔宽，端帽按链全长、续段跨度作下限——月 第 1 笔撇的起笔头（端帽链长 110）与 资 第 2 笔提的渐宽根部按原写法一个误报、一个漏报。⑤ 钩腿整条是与竖腿的厚角块，不量、记明。⑥ `regionBulgeWitness(profile)` 不需要笔名：腿型来自模块的 `leg.line`，分档在判定里按笔名做。⑦ 见证证据不足的笔也进 `stroke_checks`（规则「见证证据不足」），页面才能列出笔号。

**D10 实施后修订（2026-12-10，recompute-medians-from-outline D20 之后发现）。** 缎 第 6 笔横的中线改成直线之后，见证把 绽 9、缴 14 等 14 个字的横报成了区域鼓包，冻结清单 14 条未经人工确认的自动记录被改判需复核。逐个把字体原样叠在区域边界上核对：报的全是横自己收笔的鳞（衬线：上缘升到峰、再沿斜的右侧面在末端前不到一个笔宽处回到笔身宽），没有别笔的墨——误报，14 条已回滚。三处修订：① 直线腿的应有半宽取笔身站（宽度不超过全体 20 分位的 1.25 倍 + 4）的中位，不取全体中位——短横的鳞能占到六成测站，中位被抬高一倍多（绽 9：35 对笔身 15），衬线在末端前三十来个单位处回到被抬高的基线以内，就被当成「在笔身内部回落」；按笔身站取，鳞到末端都不回落，正是 D1 的「衬线升到末端不回落，不算」。② 横腿两端贴着端点的上侧加宽（离端点不到 1.5 个笔宽处起、总长不到 4.5 个笔宽）计入睡点留边——收笔的鳞与折角的肩；横钩的横腿接钩处的鳞原先升到腿交界前就回落，被报进可疑笔（暝 6、樘 9）。下侧（外缘侧）不加留边：在干净横的下缘贴的三角照报。③ 判定输入 `reasons` 里的 `region_bulge` 改为按当前见证重算：见证本来就在判定前按当前轮廓重算，可候选 reasons 里残留的旧命中会一直被当成阻断（applyReviewGate 把判定结果写回 reasons），修桥或刷新中线之后也洗不掉。标定：刷新过的 273 字单腿鼓包 2→0；`data/auto` 抽样 300 字 64 处／48 字 → 33 处／28 字，不再报的 31 处全在腿的两头三成以内（横的鳞、竖的起笔头、折角的肩），新报 0。

## Risks / Trade-offs

- [折笔腿的误报率未量过] → 先软档；303 字抽样校准是实施里的独立任务；阈值与排除区宽度集中在模块文件头，可调。
- [无 profile 的比例若很高，大量候选被推进人工队列] → 实现后先在 303 字抽样上量比例；超过预期就把「证据不足」降为「不适用」并记录到 results。
- [落在腿末端排除区（端帽、交界一个笔宽）的鼓包看不见] → 接受；绿 的鼓包在横的中段。排除区宽度可调。
- [切走方不可见] → 接受，proposal 已说明；错切总有接收方。
- [`OUTLINE_MEDIANS=off` 下不再有任何播放门禁] → 开关的语义是回到旧行为做 A/B，不是生产模式；完整回滚用 git。
- [算法哈希变化使全部未验收候选过期] → 既有机制。
- [历史自动落盘记录被复判降级] → 预演报告先行；人工验收记录不动；备份照既有模式。
- [直线腿的全局中位对「鼓包占了大半腿」的短腿不敏感] → 短于若干测站的腿跳过并记明；这类腿本来就在端帽与交界的排除区里。

## Migration Plan

1. 模块：`profile` 与 `regionBulgeWitness`、缓存、单元测试与夹具（绿、均匀、收尖、衬线、折笔交界、人工鼓包）。
2. 生成接入：`stroke_witness` 落候选；见证先**全部软档**（不进 `BLOCKING`），跑 303 字抽样与 273 字回归，定折笔阈值与无 profile 比例，写进 results。
3. 单腿提阻断；判定改造（删并集门禁、`missing: 'witness'`、`invalidAutomatic`）；`measurementDiff` 删两项；刷新脚本删 `--allow-playback-over`、加鼓包报告；现有测试改基线。
4. `rejudge` 预演 → 应用，出复判报告；状态索引与 `build/` 随之重建。
5. 页面：标签、`approvalReason`、`StrokePlayer` 宽度带、`shared.ts` 类型；`dist` 重建。
6. 文档：README 质量规则、SCRIPT-ISSUES、修字／读字技能速查里的门禁名与文案；results.md。

回滚：开关置 `off` 回到旧行为（无见证、无并集门禁）；数据用备份目录整批还原。

## Open Questions

- 折笔腿的阈值与排除区宽度：303 字抽样后定，不影响规格里「先进 suspect」的表述。
- `median_uncovered_px` 诊断列是否最终删除：独立小 change。
- 桥搜索是否消费见证结果对命中笔重切：根因修复，另提。
