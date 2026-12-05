# Tasks

## 1. 索引：从已验收产物收割部件实例

- [x] 1.1 写 `scripts/production/build-stroke-priors.mjs`：遍历 `data/reviewed`（只取 GSC 字且验收记录与产物哈希一致的），按部件树取每个节点（含根）名下的笔画，256px 逐笔相邻判接笔（异笔相邻像素 ≥4 记一处），登记不被任一接笔跨过的节点；输出 `data/priors/stroke-priors.json`（部件名、来源字、笔画序号、部件包围盒与长宽比、产物哈希；键排序、无时间戳）与旁文件 meta，打印整份索引的 SHA-256。验证：连续构建两次 `shasum -a 256` 相同；`女`、`子` 有实例，`好` 不提供 `了` 的实例。
- [x] 1.2 索引装载：在 `app/lib/stroke-prior.mjs` 实现 `loadStrokePriors(dir)`——缺失或哈希不符即重建，提供按部件名取实例列表与索引哈希。验证：`app/test/stroke-prior.test.mjs` 用临时目录构造小索引，缺失时触发构建、文件变化时重载。
- [x] 1.3 覆盖率报告（止损点）：脚本带 `--report` 时输出部件数、按字×部件出现次数计的需求覆盖率、当前仅软原因积压中「全部笔画可核对」的字数与清单，写入 change 目录 `coverage.md`。验证：报告可复现；可核对的积压字低于四成时在报告里写明止损并停止后续组。

## 2. 配准与逐笔度量

- [x] 2.1 笔画归属到部件节点：由 `characters[字].sequence` 与部件树给每笔找最深的有实例祖先，同名的两个部件按出现次序各自成节点。验证：单测 好 的前三笔归 女、后三笔归 子（其中两笔叶为了），林 的八笔分属两个 木 节点。
- [ ] 2.2 实例预选与配准：按目标部件包围盒长宽比预选 6 个实例；包围盒仿射起步（复用 `fit`），256px 上搜索平移 ±12 单位、缩放 0.97–1.03，最大化与原生墨迹（`data/font-inputs`）在该包围盒内的 IoU；初值不可信时改用骨架引导包围盒重试；在 512px 生成逐笔掩码并记录配准质量（门槛 0.80）。验证：单测把已验收实例平移 ≤6 单位、缩放 ±3% 后配准质量 ≥0.80；把某笔并进邻笔的合成候选要么质量低于门槛、要么骨架重试后恢复。
- [ ] 2.3 逐笔度量与分档：沿实例中线 40 个站点的覆盖曲线，缺段（起止比例、去向笔号与占比）、多出墨迹（所属参考笔、比例、起止）；阈值参数化，初值缺段 ≥25% 或多出 ≥20% 为高置信、15–25%／10–20% 为可疑。验证：夹具取已验收字合成错版（把第 k 笔左段轮廓并入第 j 笔），报告第 k 笔高置信不符、缺段落入预期区间、去向 j；原版各笔通过。
- [ ] 2.4 整字结论：pass／fail／partial，附逐笔结果、每个部件的配准质量、索引哈希与参数哈希。验证：单测覆盖三种结论，某部件无实例时结论为 partial 且该部件各笔为证据不足。
- [ ] 2.5 性能：单字核对 ≤1.5 秒（实例并集只栅格化一次、按逆映射采样）。验证：对 100 个积压字计时，p50／p95 写入 `app/test/stroke-prior.test.mjs` 旁的说明或 change 目录 `coverage.md`。

## 3. 判定接入

- [ ] 3.1 `app/lib/acceptance-with-prior.mjs` 的 `judgeWithPrior`：先调现有 `judgeAcceptance`，再套先验结论——pass 且无其他可疑笔或超限时 verdict 置 machine_pass、requires_review 置假；fail 时逐笔检查加「先验不符」条目并入可疑笔；partial 不变；两项软原因保留在 soft 与 reasons；结论带 `PRIOR_CRITERION_VERSION` 与参数哈希。验证：`app/test/acceptance-with-prior.test.mjs` 在现有判定夹具上，先验关闭时输出与 `judgeAcceptance` 逐字段相同。
- [ ] 3.2 `app/server/candidates.mjs`：`applyReviewGate` 改用包装函数并按 verdict 定状态；候选保存 `prior`（绑定 glyph_sha256、索引哈希、参数哈希），读取路径只用缓存、绑定失效即视为无先验；`summary` 的 invalidAutomatic 加先验通过例外；开关 `STROKE_PRIOR=off|report|enforce`，默认 report。验证：隔离目录接口测试——仅软原因的候选在 enforce 且先验通过时 status 为 machine_pass 并写 automatic_pass（confirmed 为假、原因里仍有软项）；report 模式状态不变；有人工退回记录时不落盘；切回 off 重新核对后回到 needs_review。
- [ ] 3.3 算法哈希不变：新文件不进哈希清单，`app/lib/bridges/` 与 `review-policy.mjs` 零改动。验证：隔离服务里先验 off 与 enforce 各生成同一字，`source.algorithm_hash` 与 revision 相同；`git diff --stat` 不含 bridges 目录；`pnpm run test` 全绿。
- [ ] 3.4 `scripts/production/rejudge.mjs` 改用包装函数并装载索引，结论记录索引哈希。验证：同一产物从 `/api/check` 与 rejudge 两条入口核对，3 个夹具字的逐笔结论与整字判定相同。
- [ ] 3.5 批量重新核对入口（服务端，不触发生成）：对给定字集重跑核对，通过的自动落盘、不符的转 needs_review，输出逐字结果。验证：隔离目录 20 字批跑后，`data/reviews`、状态索引与逐字 `/api/character` 回读三者一致。
- [ ] 3.6 页面与索引：审查页判定说明加一行先验结果（笔号与缺段）；状态索引行加 `prior` 字段。验证：浏览器回归脚本在夹具字上读到该说明；`node scripts/production/status.mjs --check` 零差异。

## 4. 读字与文档

- [ ] 4.1 `scripts/candidate-inspection/read.mjs` 打印先验一段（每笔结论、缺段与去向、配准质量），`--cand` 时现场核对。验证：对 2.3 的合成错版打印第 k 笔缺段；`--cand` 运行后目录无新文件。
- [ ] 4.2 文档：README「质量规则」加先验核对（三条结论、开关、不改算法哈希）；PRD §3 门禁表加一行；`fix-glyph-candidate` skill 把先验结果列入定位线索。验证：文档里的命令按原文可运行。

## 5. 评估与启用

- [ ] 5.1 标定：`scripts/production/calibrate-stroke-priors.mjs` 在 d48c31b9 的 27 通过字与 32 退回字、`data/reviews` 可按 `judgmentBinding` 对上的人判、442 个人工验收字上回放，输出四格表、误报清单与阈值曲线到 change 目录 `calibration.md`。验证：27/27 放行、32/32 拦下、人工验收字全部通过；不满足则调阈值并记录每次调整。
- [ ] 5.2 前向抽样：对仅软原因的积压跑核对，按 pass／fail／partial 抽 300／300／100，生成快速审查页 charList 链接交人裁决；回收后计算放行精度（含置信区间）与拦下召回，写入 change 目录 `evaluation.md`，附不一致字与笔号。验证：两份比例与样本清单、裁决记录一并落盘。
- [ ] 5.3 启用或止损：精度 ≥99% 且召回 ≥80% 时切 enforce——批量重新核对、自动落盘、重建索引与状态索引、对历史 automatic_pass 复判并应用；不达标则保持 report 并记录原因。验证：启用后新增验收数与批量结果一致、`node scripts/build/validate.mjs` 零问题；不达标时验收数不变。
- [ ] 5.4 回归与收尾：`pnpm run test`、`pnpm run test:specialized`、`node scripts/production/check-review-gates.mjs`、`check-generated.mjs` 抽查已验收字逐笔不变。验证：全部通过，实测数回填 ROADMAP「验证器」条目。

## 进展（2026-12-05，暂停点）

- 已完成：1.1–1.3、2.1。索引 4,689 个部件、17,949 个实例，来自 4,079 个已验收字，重建确定（哈希 caa6fde9a22f…）；积压 3,241 字中 3,112 字（96.0%）全部笔画可核对，止损线通过。报告与字清单见 `coverage.md`、`data/tmp/prior-*.charList.txt`。
- 进行中（代码已写入 `app/lib/stroke-prior.mjs`，尚未按验证条件验收，故未勾选）：2.2 配准（按结构位置＋长宽比＋尺寸预选实例，粗栅格平移缩放搜索，得分＝实例像素落在原生墨迹 16 单位容差内的比例，骨架引导初值兜底）；2.3 逐笔度量（每笔再平移细化 ±24 单位；沿实例中线 40 站点的覆盖曲线，接点区不计；缺段与去向、多出墨迹与区段；三档）；2.4 整字结论（证据组＝有实例的节点各核对其子树，一笔取最深可信组）。合成错版（好、林 两笔对调）均判 wrong 且去向正确。
- 首版在 200 个已验收字上：pass 141、fail 19、partial 40；单字 p50 0.7 秒、p95 1.26 秒、最大 1.7 秒（2.5 的 ≤1.5 秒在 p95 达标、最大值超）。fail 里可能混有已验收数据的真实错笔，须人工裁决后才能定阈值。
- 936 字（仅软原因且无其他可疑）实跑，默认参数：pass 690（73.7%）、fail 98、partial 148；一级 365 字里 pass 235／fail 55／partial 75。清单 `data/tmp/prior-run-{pass,fail,partial}.charList.txt`，机制分组与审查页链接见 `preview.md`，放大对照图 `data/tmp/prior-preview/`。fail 按部件成簇：艹字头 38 字「缺段＋多出」、虫／舟等 43 字「多出墨迹」。
- 放大看过 5 个 fail：螨（蠕、蚋 同因）、硬、卷、说 都是误报——实例与目标里同一部件的比例不同（虫 的中 取不到同位置的干净实例，只能用 翀 的中），细横被放到偏 20–50 单位的位置，逐笔平移细化（±24 单位）拉不回来；脊 第 9、10 笔像是两横次序对调，可能是已验收数据里的真实错笔（未渲染，待人在审查页看）。把逐笔平移范围放到 ±48／±64 单位，200 个已验收字上 pass 147→160→168、fail 11→8→6，但 p95 从 1.7 秒涨到 2.6／3.8 秒。
- 结论：首版还不能用来自动放行；先修两处系统性误报（实例比例不同、交叉块归属），再标定、再评估。设计问题仍待定：先验通过若只解除软原因，上限是这 936 字；要覆盖其余约 1,400 字，须同时核对中线位置与方向（覆盖 strokeReview 的可疑笔与加粗中线超限；规则命中仍保留）。

## Workflow follow-up

- 归档时把两份 delta 同步进主规格（`stroke-prior-verification` 新建，`automatic-stroke-acceptance` 更新）。
- 达标启用后把实测的精度、召回与新增验收数写进 ROADMAP 当前数。
