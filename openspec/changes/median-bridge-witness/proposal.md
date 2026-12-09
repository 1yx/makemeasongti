# Proposal

## Why

播放覆盖门禁（`median_uncovered_px`：所有中线按 80 宽描边、起收端顺延 50 后没盖住的墨迹像素，阈值 12500／10000）的目的是让中线反向暴露切分桥的错误。但它量的是**并集**——墨迹的并集被中线的并集盖住了多少——而错桥挪动的是**归属**：哪笔拥有哪块墨。并集不变，带照样盖住，门禁结构上看不见这一类错误。实例 绿：自动桥在 pinch 点 B 把一条 O–F 切成 O–B 加 B–F，竖钩顶上的三角归了横；第 6 笔横的区域沿中线下侧半宽 15 → 23 → 30 → 37 → 15（s＝44–53%），uncovered 4754，`machine_pass`，页面状态行「自动检查通过」。中线本身没有错——按腿量的中线跟着笔身走、主动忽略鼓包，恰恰因此把桥错藏了起来。

见证在逐笔半宽剖面里：干净的笔画沿中线均匀（横、竖）或平滑收尖（撇、捺），别笔切来的墨是**单侧、中段、升起又回落**的鼓包。273 个刷新过中线的已验收字验证：单腿笔名中段鼓包 0 例（4 个粗短横的命中落在右端衬线起点，属端帽范围），绿 第 6 笔一处 2.2 倍笔身。门禁要回答的是「中线能不能解释自己那笔的区域」，不是「所有带盖住了多少墨」——换问法，而不是调阈值。

## What Changes

- `app/lib/bridges/outline-median.mjs`：`outlineMedianForStroke` 在 `{line, reason}` 之外返回该笔的 `profile`——每条腿的起止与交界位置、笔身内部的有效测站（位置、宽度、外缘与内缘命中点）、起收端帽范围——随路径缓存；新增 `regionBulgeWitness(profile)`：逐腿、排除端帽与腿交界，单侧半宽相对运行中位（±10% 腿长）超过 1.6 倍且在腿结束前回落到 1.3 倍以内的报鼓包，给腿、位置、侧、半宽、笔身宽度与面积。
- 生成：`outlineMedianPass` 对每笔算见证，候选新增 `stroke_witness`（鼓包清单，或模块算不出中线时记证据不足）；`OUTLINE_MEDIANS=off` 时不产出、判定不据此阻断。
- 判定（**BREAKING**：验收判据变更）：`strokeReview` 删去 `uncovered`／`limit`／`exceeds`，只保留按参考形状的可疑笔；见证命中写进 `stroke_checks`（规则「区域鼓包」）——单腿笔名（横竖撇捺点提）的命中进 `BLOCKING`（`region_bulge`），折笔腿上的命中先进 `suspect_strokes`，303 字抽样校准后再提；无 profile 的笔记 `missing: 'witness'`，进入人工队列。`stroke_playback_review` 保留为「需播放复核」的通用软标记，不再由 uncovered 驱动。
- 复判与一致性：`app/server/measure.mjs` 删去 `>10000`／`>12500` 两项同侧比对；`rejudge`、`check-review-gates`、`stroke-junction-validation`、`refresh-accepted-medians` 改用新判据，`--allow-playback-over` 删除（刷新脚本只报告鼓包、不因此保留——桥与区域没变，鼓包是刷新前就有的）；`candidates.mjs` 的 `invalidAutomatic` 改按 `region_bulge` 判。
- 页面：`labels` 补 `region_bulge`（区域鼓包）与 `median_undercovered`（中线覆盖不足，原先显示裸码）；`approvalReason` 渲染 `stroke_checks` 的规则与说明（「第 6 笔 横 中段 49% 处下侧半宽 35，笔身 16」），删去「加粗中线未覆盖 N 像素（上限 M）」；`StrokePlayer` 的加粗层从固定 80 宽改为逐笔自身宽度带并高亮解释不了的墨，数据来自候选的 `stroke_witness`，页面不重算。
- `median_uncovered_px` 与两处 `uncoveredByMedians` 保留为诊断量（栅格测试与冻结夹具引用它，作粗覆盖指标仍有用），不再参与门禁与一致性比对。
- 测试与数据：绿 当前候选入夹具；273 刷新字单腿零误报回归；折笔交界与端帽排除回归；现有断言 uncovered／limit 的测试按新判据改；实现后 `rejudge` 全量历史出报告，`build/` 随状态变化重导出。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `automatic-stroke-acceptance`：新增需求「逐笔报告中线解释不了的墨」——与「逐笔报告中线覆盖不足」并列的逐笔检查；第一条需求里「横只剩半截、另一半归入相邻笔，列出可疑笔号及归属原因」的场景在本 change 之前只有交叉处（`crossing_misassigned`）有见证，T 形 pinch 接合处没有。
- `outline-stroke-medians`：新增需求「模块输出腿、内部测站与端帽范围供见证」。该能力由 `recompute-medians-from-outline`（31/31，尚未归档）引入，主规格里还不存在；本 change 归档须在其之后，delta 用 ADDED 追加。

## Impact

- `app/lib/bridges/`：`outline-median.mjs`（profile 与见证，自动进入 `algorithmHash`，全部未验收候选过期一次）、`stroke-review.mjs`、`acceptance-judgment.mjs`、`generate.mjs`（`outlineMedianPass` 写 `stroke_witness`）。
- `app/lib/`：`acceptance-with-prior.mjs`、`review-policy.mjs`、`stroke-prior.mjs`、`crossing-bands.mjs` 里读 `uncovered`／`limit` 的地方。
- `app/server/`：`measure.mjs`、`candidates.mjs`（`invalidAutomatic`）、`index.mjs`。
- `scripts/`：`production/refresh-accepted-medians.mjs`、`rejudge.mjs`、`check-review-gates.mjs`、`check-stroke-geometry.mjs`、`manual-table.mjs`、`coverage-report.mjs`、`select-batch.mjs`、`shard-queue.mjs`、`verify-batch.mjs`、`freeze-miscut-samples.mjs`、`stroke-junction-validation/lib.mjs` 与 `validate.mjs`、`candidate-inspection/lib.mjs`、`charlist-flags.mjs`、`simulate-semantic.mjs`——逐个处理对 uncovered／limit／`stroke_playback_review` 的引用；历史复审记录里的 `stroke_playback_review` 原样只读，不批量改写。
- `app/web/src/`：`shared.ts`（labels、`automatic_review` 类型）、`review/ReviewPage.tsx`、`review/StrokePlayer.tsx`；`dist` 重建。
- 测试：新 `region-bulge-witness.test.mjs`；`acceptance-judgment`、`acceptance-with-prior`、`conventions`、`ren-shoulder-acceptance`、`rejudge`、`production-api`、`batch-shard`、`undercovered-medians`、`raster-node`、`geometry-boundary`、`median-outside` 里按 uncovered／limit 写的断言。
- 不在范围：修桥搜索本身（pinch 点偏好 O–B–F 的根因）——本 change 只让门禁抓得住，修法另提；切走方（竖钩 少了顶）的见证——只体现为中线短十几个单位，与正常起笔斜面分不开，不抓；删除 `median_uncovered_px` 的计算。
