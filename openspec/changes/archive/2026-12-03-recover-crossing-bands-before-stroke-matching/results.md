# Results

实现位置：`app/lib/bridges/crossing-bands.mjs`（切刀四臂分类、交叉带配对补桥、端切证据、三叉接点楔形与衬体切法、起笔绕行衬尖修正、两遍生成的触发与采纳判定）；`generate.mjs` 两遍生成（先原流程，需要时打开恢复开关重跑）、恢复模式下的补带与名形矛盾罚分；`recovery.mjs` 端切／带侧切保护、跨子路径短桥候选、换桥扩展、笔数对了但对应代价仍高的状态留在前沿；`left-ren-template.mjs` 模板替换后端切核对；`stroke-geometry.mjs` `orientationPenalty`。
回归：`app/test/crossing-bands.test.mjs`（4 条：隔离 DATA_DIR 七字对照、去的模板来源、端切保护与拐角撤销、丫 衬体与起笔）、`app/test/crossing-rectangle.test.mjs` 新增 3 条（央 一处、冉 两处补带；T 口与折角反例）；夹具 `app/test/fixtures/crossing-bands/seven.json`。

## 修前（02d734f8，隔离 DATA_DIR 默认生成，/tmp/gsc/crossing-bands-before.json）

七字共 55 项逐笔差异：友 顶横右半分给撇、长撇／短横／捺连成一面；去 竖带底横左段、横槽位是小块、撇折带底横右段（却模板的斜切）；东 横带进撇段、撇折只剩折段、竖钩上段并在折段里；央 竖带底横左段成 L；冉 中竖吞两处交叉面、中横中竖对调；甩 默认路径 8 区域笔数不符；丫 竖顶衬体分给撇。

## 修后（任务 4.1：隔离目录、只带 却 的模板来源、不带草稿与同字模板，页面同流程 generate→浏览器测量→check→贴边修补）

| 字 | rev | 方法 | 桥 | read.mjs | 修补前 缺失/溢出 | 修补后 缺失/溢出 | 越界 碎片 空笔 | 状态 |
|---|---|---|---|---|---|---|---|---|
| 友 | 271f5c9b8bd3 | median_guided_bridge | 10 | ✓ | 1/2 | 1/2 | 0 0 0 | machine_pass |
| 去 | db24448e702a | native_vector | 7 | ✓ | 2/0 | 2/0 | 0 0 0 | machine_pass |
| 东 | dd5d52224c31 | median_guided_bridge | 8 | ✓ | 4/1→0/1 | 0/1 | 0 0 0 | machine_pass |
| 央 | bd2edfd78fe1 | native_vector | 12 | ✓ | 0/1 | 0/1 | 0 0 0 | machine_pass |
| 冉 | c1376f946529 | native_vector | 20 | ✓ | 1/0 | 1/0 | 0 0 0 | needs_review（uncertain_stroke_correspondence、stroke_playback_review） |
| 甩 | f0472df4a99d | median_guided_bridge | 14 | ✓ | 3/3 | 3/3 | 0 0 0 | machine_pass |
| 丫 | ba7a25b53bd6 | native_vector | 1 | ✓ | 0/0 | 0/0 | 0 0 0 | machine_pass |

七字 read.mjs 均 ✓（修补前后），浏览器 1024 栅格每字缺失与溢出各 ≤3（东 的 4 px 由页面贴边修补收到 0），无越界、碎片、空笔；逐笔对照人工基准（探测点归属与有向中线云代价 ≤30、方向一致）全部通过（`crossing-bands.test.mjs`）。冉 停在 needs_review：makemeahanzi 参考里中竖、中横的笔序与规范相反，恢复模式按名形矛盾罚分取骨架对应（笔序正确），代价仍标不确定，交人工播放确认。

## 回归（任务 4.2）

- `pnpm test`：167/167（修前 160/160；新增 1 个测试文件并扩充 1 个已有文件，共新增 7 条）。
- `node scripts/production/check-review-gates.mjs`：5/5，与修前一致。
- 交叉相关：crossing-rectangle 15/15、crossing-group、crossing-outline、raster-geometry-gates 全过；已验收字的重建对照（牌 馞 齉 牁 施 的 绢 馧 罐 …）全过——两遍生成让原流程已合格的字不走恢复路径，产物不变。
- `check-generated` 抽查：十 什 的 与冻结产物一致；绢 第 2 笔、馧 第 18 笔的中线差异修前即存在（与本次无关）；冉 去 为草稿验收产物，默认路径的中线采样点略有差异（笔序、方向、区域一致）。
