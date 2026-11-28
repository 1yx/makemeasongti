# Design

## Context

动机与影响面见 proposal.md。与本设计相关的现状：

- 生成端收点块在 `app/lib/bridges/generate.mjs`（现 941–985 行），对所有路径执行：出区判定 `outside()` 用 `tool.svg.getPolygonApproximation(path, 4)` 的多边形做偶奇检验；`settled()` 要求 8 个方向 3 px 内都在区内；`interior()` 为「出区，或语义恢复路径下距边界不足 1.5 px」；中间点以离它最近且 settled 的采样点为锚点二分找位置、再沿连线回退 4 px；首尾两点不动。
- 审查端 `scripts/technical-validation/geometry.js` 的 `measure`（114–143 行）：1024 栅格、Canvas 反走样填充，像素按 alpha ≥128（覆盖 ≥50%）算填充；采样点按 `floor(x)`、`floor(900−y)` 落像素；`components_4` 按 4 连通计数，`small_components` 为面积 <20 px 的分量数（仅供报告）；`fragmented_strokes` 取 `components_4 > 1`。`repairMedianEndpoints`（162 行）只收端点：向邻点按 `Math.round` 整数步进，最多 4 单位，收不进则保持原值。`repairBoundary` 的锥形填充阶段要求岛与主体间部分覆盖的像素链 ≤8 格，腹 的针尖超出该限制而返回空。
- `tool.svg` 是 vendor/makemeahanzi-tool 的 `lib/svg.js`：`getPolygonApproximation(path, tolerance)` 按容差细分曲线为闭合多边形，`polygonContainsPoint` 为偶奇判定，`convertSVGPathToPaths` 拆子路径。
- `app/server/context.mjs` 的 `algorithm_hash` 覆盖 `generate.mjs`、`geometry.js` 等；哈希变化后 `candidates.stored()` 把未验收候选标 stale。AI 预审记录按产物指纹沿用（626c885b）。整批重建用 `scripts/production/drive.mjs`，口径标定用 `check-review-gates.mjs`／`rejudge.mjs`。栅格器在 Node 测试里经 `scripts/validation-browser.mjs`（`launchBrowser`／`withStaticServer`）于 Chromium 页面内运行。

## Goals / Non-Goals

**Goals:**

- 生成端与审查端对「越界」的判定落到同一条像素覆盖规则上，新候选不再出现亚像素越界；端点与中间点都覆盖，且不写像素补丁。
- 碎片判定排除噪声岛，真断开不受影响。
- 口径变更只动真正会被栅格判出的点，重建后产物指纹变化的字控制在 ≈82 个。

**Non-Goals:**

- 不改栅格器的 50% 规则、分辨率或反走样方式；不改 `small_components` 的 20 px 常数。
- 不改「抹平合成差异」的锥形填充修复（其 8 格限制保留）；不改 `/api/repair` 只允许微调端点的约束。
- 不处理收不进的端点（仍判越界、交人工），不处理 166 个真正断开的字。

## Decisions

1. **服务端像素覆盖用精确裁剪面积而非子采样。** 把本笔轮廓以容差 0.25 逼近为多边形，按子路径包含深度取奇偶符号，用 Sutherland–Hodgman 裁到采样点所在像素矩形 `[floor(x), floor(x)+1) × (900−floor(900−y)−1, 900−floor(900−y)]`，面积比即覆盖。子采样 16 点的估计误差约 ±10%，在 50% 边界附近会与 Canvas 判定反向。实施改为对像素所在扫描线求边交点、奇偶配对后积分（Sutherland–Hodgman 裁剪在细长笔画经过像素旁时会沿裁剪边生成退化连接边、面积翻倍，弃用）；估计量是精确面积，解析用例（整像素、半像素三角形、带孔）误差 <1e-3。它与 Chromium 反走样的差别不在估计端而在渲染端：细薄部分像素上 alpha 并非精确面积，113 个越界点的绝对偏差 p90 0.08、最大 0.17，整像素则完全一致。多边形按笔缓存，每字成本可忽略（隔离重建 82 字耗时 −0.2%）。
2. **收点阈值取 60%，高于审查端 50%。** 留出 Canvas 反走样与精确面积的偏差余量（p90 0.08、最大 0.17，0.6 可覆盖 94.7% 的越界点）；实测贴边中间点 1671 个中 [50%, 60%) 9 个、抽样端点 0.044%（全库约 320 个端点、约 300 字会被多收 1 单位）——比提案预估的「≈82 字」多，这是为渲染器差异付的保险费。常量在 `median-coverage.mjs` 具名并写入候选 `log`。
3. **中间点沿用现有锚点二分与回退 4 px 的收点机制，只换触发条件。** 触发改为「像素覆盖不足 60%」；语义恢复路径原有的 1.5 px 边距作为附加触发保留，避免改变该路径既有结果。全路径 1.5 px 边距的替代方案会动 167 字，是本方案的两倍，故不采用。
4. **端点收点照搬浏览器端 `repairMedianEndpoints` 的规则。** 沿中线向邻点按 `Math.round` 整数步进 1..4 单位，首个覆盖 ≥60% 的位置即采用，否则保持原值。两端同规则使新生成的候选在审查页「抹平」时不再有端点可收，草稿与候选不再新增 `median_endpoints`。
5. **碎片口径改在 `measure`：`components_4 − small_components > 1`。** `components_4` 与 `small_components` 字段原样保留，验收判定、抹平修复与报告读到的 `fragmented_strokes` 自然变为非噪声口径。`selfCheck` 现有 8×8 用例的 20 px 阈值按 `(1024/size)²` 放大后无法表达噪声岛，新增用例改在 1024 栅格上以小矩形构造：一个 ≥20 px 主体加 1 px 岛不判碎片，两个各 ≥20 px 的分离矩形仍判碎片。
6. **两处改动合并为一次哈希变更，顺序为：隔离实现与测试 → 隔离数据上重建受影响字集核对 → 整批重建并核对记录。** 受影响字集固定为口径变更前的三个清单：82 个中线越界字、34 个噪声碎片字、166 个真碎片字，作为验收与回归样本冻结到 `app/test/fixtures/`。

## Risks / Trade-offs

- [覆盖估计与 Canvas 反走样在个别像素仍可能相差 1–2%] → 60% 阈值吸收；残余情形继续被拦并可人工「抹平」端点，不放宽审查端口径。
- [细多边形逼近增加生成耗时] → 按笔缓存；在整批重建时对比每字耗时，超出原耗时 20% 则把容差放宽到 0.5 并重测覆盖估计误差。
- [收点把中线推离骨架中心最多数单位] → 受现有回退 4 px 与锚点 settled 约束；显示尺寸下不足 1 px，但产物指纹变化，相关字 AI 预审记录须重绑。
- [<20 px 的真实断片不再阻断] → 该尺寸在 1024 栅格不可见，`small_components` 仍逐笔报告供审计；验收判定不读该字段，口径与报告分离。
- [整批重建期间页面逐页自动重建与人工操作交错] → 沿用 99798c24 的做法：先在隔离 DATA_DIR 上完成 116 字核对与 166 字回归，再对正式数据运行 `drive`，前后对 `data/reviews`、`data/reviewed` 做目录哈希比对，不一致即停止并回退两处改动。
- [回退] → 还原 `generate.mjs` 与 `geometry.js` 两个文件，哈希回到旧值，候选再次标 stale 重建；人工记录不参与回退。

## Migration Plan

1. 冻结样本：从当前 `data/auto` 导出 82／34／166 三个字集及逐笔指标到 `app/test/fixtures/raster-gates-samples-20261128.json`，记录口径变更前的 `median_points_outside`、`components_4`、`small_components`。
2. 隔离实现：在临时 DATA_DIR 上改 `generate.mjs` 与 `geometry.js`，单元测试与 `selfCheck` 通过后，对 116 个受影响字强制重建并用审查页栅格器复测，期望 82 字越界 0、34 字碎片 0、166 字仍碎片；同时统计 [50%, 60%) 覆盖的现有点数与每字生成耗时。
3. 正式重建：对 `data/reviews`、`data/reviewed` 做目录哈希快照，运行 `pnpm run drive` 整批重建，`check-review-gates` 与 `rejudge` 标定，再比对快照；产物指纹变化的字交 AI 预审重绑（626c885b 流程）。
4. 人工抽查：三个字集各抽 10 字在审查页播放核对，重点看收点后的中线是否仍居中。
