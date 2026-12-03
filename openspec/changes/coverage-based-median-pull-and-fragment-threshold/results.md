# Results

## 任务 4.1（样本范围，2026-12-03 11:19–12:16）

- **范围**：三组样本去重 256 字（越界 82、噪声碎片 34、真实碎片 166；279 个二三级、2 个非 GSC 回归字、3 个一级已验收），253 个过期字按算法 `4b1c7da0` 用 `drive.mjs --file data/tmp/raster-gates-samples-20261203.txt --port 4411` 重建（浏览器几何检查，页面同流程），55.7 分钟、零错误、一遍结束。全库其余过期候选（二级 1996、三级 1331、一级未验收约 1080——今日算法再变后又过期）未重建，「全库计数与 1.1 字集相符」一条待整批重建后再核。
- **快照**：跑前 `data/reviewed` 3950、`data/reviews` 4902 个文件的哈希；跑后 reviewed 新 41、改 0、删 0，reviews 新 41、改 0——跑前已验收的产物与人工记录全部不变，新增的 41 条都是本次自动落盘（automatic_pass，未确认）。
- **复测**（`data/tmp/verify-raster-gates-20261203.mjs`：对落盘候选用审查页同一份 geometry.js 量 1024 栅格；报告 `data/tmp/raster-gates-verify-20261203.json`）：

| 组 | 字数 | 越界 0 | 碎片 0 | 仍碎片 | 缺失／溢出 ≤3 | 已验收（自动） | needs_review | failed |
|---|---|---|---|---|---|---|---|---|
| 越界 82 | 82 | **82** | 81 | 1（瀵 第 9 笔） | 80 | 23 | 58 | 1（㧐） |
| 噪声碎片 34 | 34 | 34 | **34** | 0 | 34 | 9 | 25 | 0 |
| 真实碎片 166 | 166 | 166 | **159** | 7 | 159 | 15 | 151 | 0 |

  - 「82 字越界 0」「34 字碎片 0」成立：覆盖收点（≥60%）与噪声岛口径（≥20px）按设计生效。
  - 「166 字仍碎片」不再成立，而且是往好的方向：159 字在后续算法（笔数恢复、碎片修复、中线收点、交叉带等）下已无碎片且只剩软原因（151 字只剩对应不确定／播放复核），几何 ≤3/3；仍碎片的 7 字（寁 懋 橼 瀵 藦 霖 麓）全部被 ≥20px 口径检出——阈值没有把它们藏掉，这一条的本意（真实断笔不被当噪声放过）得到验证。
  - 越界组里 㧐 为 `generation_failed`（SCRIPT-ISSUES B20261202-深度路径：局部笔数恢复后代价为负，上游抛 Malformed cost_matrix），与覆盖收点无关。
- **闸门**：`check-review-gates.mjs` 5/5；`rejudge.mjs`（只读，`data/tmp/rejudge-20261203.jsonl`）：样本里 44 个自动落盘产物复判全部放行（blocking 空），212 个尚无产物。
- **索引**：machine_pass 3419→3460，automatic_pass 3275→3316，accepted 3696→3737（一级 2418 不变）；按新算法哈希重算后 stale 3353→4182（一级未验收候选再次过期）。

## 任务 4.2（AI 预审重绑与重筛，2026-12-03 12:30–15:40）

- **重绑审计**（`data/tmp/prescreen-rebind-20261203.mjs` dry-run，报告 `data/tmp/prescreen-rebind-20261203.json`）：样本 256 字逐条比对 `ai_prescreen.product_sha256`／`glyph_sha256` 与当前产物——需要重绑 0 条，沿用 1 条（`product/keep`），其余 255 字本就没有当前产物的 AI 预审记录（`none/screen` 199 ＋ `none/screen/中线变` 56，即重建前后中线变化过的字）。验证项「重绑清单与中线被收点的字集一致、未变化产物的记录沿用」成立；差异即这 255 字的新记录，逐字说明写在各字 `data/reviews/<codepoint>.json` 的 `ai_prescreen.note` 与 `per_stroke[].issue`。
- **重筛**：255 字分 13 批用 `scripts/candidate-inspection/ai-screen.mjs --prepare/--write` 逐字读审图页（区域、中线、参考中线、交叉窗口），只写 `ai_prescreen`，不碰人工 `decision`；提交 `6d10524b`（中线变化 56 字，55 写入）、`49b244aa`、`2ed82a84`、`c2913b66`、`431efd4b`、`d2cbddb9`、`e8143275`、`169f4391`、`96011c25`、`1ce27c31`（其余 199 字，每批 20 字）。每批 `写入 N 字，拒写 0 字`，`data/auto-status.json` 快照不变（machine_pass 3460／needs_review 487／stale 4182／awaiting_geometry 1／failed 1；accepted 3737）。
- **结果**（按 reviews 文件实算）：

| 结论 | 字数 | 字 |
|---|---|---|
| 通过 | 75 | 仄啬奓嶝幂昃焱燚皙磐荃莅蒈袅訇辌逖隼鹫 岱暹荏莜 吖扊燹疭芡苁莞 萁萃贲 垈埆奎孓孚孛宥寐 徵恁憭杳枭桀棻 牮獠穙 筀簖縻翟茌茯 荇莠蓓蓰蓿藓 蘅虞衢裳赉蹙逶 霖霰鬏鹙麽 |
| 存疑 | 8 | 孰湍漫𬞟淏潦瘠菏（主因氵第三笔竖提形：竖提形区域配直线中线切角） |
| 不通过 | 171 | 见各字记录；含 𥑖𪨶𫚖𬍡𫄸𬸚 |
| 无法生成 | 1 | 㧐（`generation_failed`，B20261202-深度路径，待单独修） |

- **与机器错笔的关系**（其余 199 字，第 4–13 批）：机器报错 120 字里 AI 也判不通过 117、改判通过 3（垈孓孛：所报「区域带岔」实为该笔自己的钩／撇尾）；机器未报 121 字里 AI 通过 53、存疑 5、补判不通过 21（憆磬绗蒎冕囿圌墡嬷孱屦廨梵槊窭筱粲芨荪菰藦）。机器读图报 `extraction_error`／`Cannot read properties of undefined` 的（藦、𫄸）按图直接判。
- **重复机制**（不通过字的主因，按出现频次）：横被竖切成两半、左半并入竖区或与邻笔连成一面（樊鳅懋螯衠蹩遨釐赝麇…）；广／厂之横被切成多段各归不同名（麇）；横折／横折钩只剩横段无转折（衠觱闿阇麀麓黛…）；名形互换（横↔竖、撇↔捺、点↔竖；阉奄 8 笔、鬣髟 10 笔、黛代 5 笔整体错位）；竖弯钩／捺中线只取尾端一小段（蘧髹麇）；碎片中线（釐 2 横 1×12）；撇被横切成上下两半（阇）。
- 通过率低（75/254）与 4.1 的 `needs_review` 151/166 一致：这批字本就是 1.1 里几何最差的真实碎片／越界字，覆盖收点后几何已达标，但笔画对应仍要靠后续的部件模板／修桥草稿处理。

## 任务 4.3（人工抽查队列，2026-12-03 15:50 发起）

- **抽样**：三组各 10 字，按「AI 通过且待人工确认」优先，再掺自动落盘的通过字、存疑字、AI 不通过字（验 AI 的退回理由是否成立）；30 字候选都是当前算法 `4b1c7da0` 的产物（无 stale／failed），打开审查页不会触发自动重建。清单与看点如下，「结论」列待人工按 y／n 后补（笔号、预期、实见）。
- **审查页**（你的 4410 服务；`charList` 限定左侧队列，j／k 在组内切换，y／Enter 验收、n 退回并填意见）：
  - 越界组：http://localhost:4410/#/review?char=幂&charList=幂荏袅訇隼仄昃湍佽纶
  - 噪声碎片组：http://localhost:4410/#/review?char=扊&charList=扊燹萁萃吖芡贲腹砼绗
  - 真实碎片组：http://localhost:4410/#/review?char=垈&charList=垈宥枭茯霖孓孛淏橼藦
- **重点**：收点后中线是否仍居中（每笔揭示时看中线有没有贴边／出区）、揭示是否贴合（笔画头尾与真实字形对得上、交叉处归属不串）。自动落盘的 11 字按 y 即「追认人工确认」；腹已人工验收过，只看第 12 笔不必按键。

### 越界组（82 字：自动 23／待审 58／失败 1）

| 字 | 状态／记录 | AI | 看点 | 结论 |
|---|---|---|---|---|
| 幂 12 笔 | needs_review／pending | 通过 | 横×撇、竖×横折钩交叉矩形 | |
| 荏 9 笔 | needs_review／pending | 通过 | 撇末接竖顶（机器报 29° 接缝歧义） | |
| 袅 10 笔 | needs_review／pending | 通过 | 第 4 笔竖折折钩的「岔」是自身折段 | |
| 訇 9 笔 | needs_review／pending | 通过 | 横折钩弯钩段、言的横折 | |
| 隼 10 笔 | needs_review／pending | 通过 | 撇与竖接点、四横与竖交叉 | |
| 仄 4 笔 | machine_pass／automatic_pass | 通过 | 撇与捺上段共边处切刀锯齿、中线是否各自在笔内 | |
| 昃 8 笔 | machine_pass／automatic_pass | 通过 | 竖×横、竖×横折交叉 | |
| 湍 12 笔 | machine_pass／automatic_pass | 存疑 | 氵第 3 笔竖提形：中线沿竖段向上的方向与运笔相反（同类：漫 淏） | |
| 佽 8 笔 | machine_pass／automatic_pass | 不通过 | 第 4 笔提的区域左多出横臂（连面） | |
| 纶 7 笔 | machine_pass／automatic_pass | 不通过 | 第 1、2 笔撇折区域为实心三角（纟同类：纴 绀 绶） | |

### 噪声碎片组（34 字：自动 9／待审 25）

| 字 | 状态／记录 | AI | 看点 | 结论 |
|---|---|---|---|---|
| 扊 12 笔 | needs_review／pending | 通过 | 两个火的撇捺起止与交叉 | |
| 燹 18 笔 | needs_review／pending | 通过 | 弯钩钩向、平撇起止、撇捺交点 | |
| 萁 11 笔 | needs_review／pending | 通过 | 艹＋其 | |
| 萃 11 笔 | needs_review／pending | 通过 | 两个人的撇捺 | |
| 吖 6 笔 | machine_pass／automatic_pass | 通过 | 口＋丫 | |
| 芡 7 笔 | machine_pass／automatic_pass | 通过 | 横撇拐点、撇捺起止 | |
| 贲 9 笔 | machine_pass／automatic_pass | 通过 | 卉＋贝 | |
| 腹 13 笔 | machine_pass／reviewed_pass（已人工验收） | 存疑 | 第 12 笔折角处 1px 岛（几何报碎片），看是否需处理 | |
| 砼 10 笔 | machine_pass／automatic_pass | 不通过 | 口的顶横并进人的撇区，第 4 笔横折只剩竖段 | |
| 绗 9 笔 | needs_review／pending | 不通过 | 彳的撇竖连面；第 5 笔只剩 16 单位碎片 | |

### 真实碎片组（166 字：自动 15／待审 151）

| 字 | 状态／记录 | AI | 看点 | 结论 |
|---|---|---|---|---|
| 垈 8 笔 | needs_review／pending | 通过 | 斜钩钩向、土的竖与两横（机器 错笔 4 未见问题） | |
| 宥 9 笔 | needs_review／pending | 通过 | 宀＋有 | |
| 枭 8 笔 | needs_review／pending | 通过 | 竖折折钩拐点与钩向 | |
| 茯 9 笔 | needs_review／pending | 通过 | 亻＋攵撇捺起止 | |
| 霖 16 笔 | needs_review／pending（机器仍报 composite_difference／fragmented_strokes） | 通过 | 4.1 里「仍碎片」之一；图上未见碎片，验收按钮若被禁先试「抹平」 | |
| 孓 3 笔 | machine_pass／automatic_pass | 通过 | 机器 错笔 1，AI 看是钩自身；验 AI 的改判 | |
| 孛 7 笔 | machine_pass／automatic_pass | 通过 | 机器 错笔 5（横钩），AI 看钩在；验 AI 的改判 | |
| 淏 11 笔 | needs_review／pending | 存疑 | 氵第 3 笔竖提形，直线中线切角 | |
| 橼 16 笔 | needs_review／pending | 不通过 | 4.1 里「仍碎片」之一；只有口的横折区带岔（第 9 笔） | |
| 藦 18 笔 | needs_review／pending（机器 stroke_count_mismatch／extraction_error） | 不通过 | 艹与莫前 14 笔对应全错；验 AI 读图结论 | |

## 待办

- 全库其余过期候选（4182 个）的整批重建不属本变更（4.1 已改为只做样本，2026-12-03）；重建后可按本页同法核对全库 `median_points_outside`／噪声碎片计数与 1.1 字集相符、真实碎片只剩上表 7 字。重建后另有一批产物指纹变化需要重绑（一级 369 字清单 `data/tmp/ai-rebind-invalidated-20261202.txt` 已列、未重审）。
- 㧐 深度路径 `Malformed cost_matrix` 单独立项修复。
- 4.3 人工抽查：三组各 10 字完整播放（队列见上；结论待人工回填后归档本变更）。
