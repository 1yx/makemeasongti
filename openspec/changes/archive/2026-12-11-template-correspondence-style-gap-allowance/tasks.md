# Tasks

## 1. 迁移对照脚本（回归夹具）

- [x] 1.1 `scripts/production/template-transfer-regression.mjs`（只读、不起浏览器、不写 data）：按目录顺序抽 N 个目标（默认 200，`--n 0` 为全部），每个目标取 `automaticComponentsFor` 里前两个「槽位是整数且等于来源槽位」的模板，跑一遍 `applyComponentBridge`；报告成功与否、`order`、`reversed`、代价、迁移出的部件笔画是否与已验收产物逐笔相同、失败原因（归类：代价／歧义／端点／切刀／范围）；选项 `--n`、`--per`、`--chars`、`--json`、`--baseline 报告.json`（与基线逐对比较，列出成功与否翻转、对应或方向不同、与产物一致性变化的）。验证：改动前的代码跑 `--n 200` 得到 design D1 第一行的数字——372／400、代价中位 0.013；`--baseline` 指向自己时列出 0 条。
- [x] 1.2 单测 `app/test/template-transfer-style-gap.test.mjs`（名字沿用，文件头注明）：夹具取 计→什@1（十）、汇→汁@0（氵）、抑→仰@1（卬）三对（来源候选冻结在 `app/test/fixtures/`，目标输入现取），在内存里当作已人工确认。断言：模板中线是现量的（与来源产物里同笔的中线不同，且各点在本笔内）；计→什、汇→汁 成功，把来源的中线换成按轮廓量重算的再建模板，结果（对应的区域、各笔方向）相同；模板中线整体挪远 300 单位时被代价门槛拒绝、原因里的门槛是尺度的 7.5%；外层再跑一遍缩小的对照（60 个目标）对基线摘要，成功与否翻转与对应不同的对数不超过夹具里列明的。验证：`node --test app/test/template-transfer-style-gap.test.mjs` 通过。

## 2. 模板中线现量

- [x] 2.1 `componentBridgeTemplate`：模板各笔的中线改为 `outlineMedianForStroke(来源该笔的轮廓, 该笔的笔名, 来源产物该笔的中线).line ?? 来源产物该笔的中线`，第一次用到 `medians` 时才量（不可枚举的 getter，列模板时不量；`withMedians` 在加字段时原样带过去），模板带 `names` 与 `count`；删掉 `styleGap`；`generate.mjs` 列槽位模板的循环先看 `count`。验证：抽 20 个来源，模板 33 笔的中线各点都在本笔轮廓内（`containsPoint`），且都与产物现存的中线不同。
- [x] 2.2 模板 `sha256` 随 `names`、`count` 变（`componentFor` 的 identity；现量的中线由来源轮廓与笔名决定，不进 identity，来源刷新后 sha 不变），`componentVersion` 跟着变。验证：计 的 十 模板去掉 `names`／`count` 后 sha 不同；轧、钓、鲍 的存档候选 `component_templates` 版本与现值不一致，装载时按既有规则标 stale。

## 3. 比较时目标区域同规则量

- [x] 3.1 `applyToScope`：比较用的目标中线改为 `outlineMedianForStroke(区域轮廓, template.names[k], 区域追踪中线).line ?? 区域追踪中线`，代价矩阵每格按模板那一笔的笔名量；端点检查与横撇的 `matchesFallingTurn` 用同一条线（已按笔名定向，不再套 `reversed`）；`reversed` 仍对追踪中线判；三道门槛的数值不动，删掉容差、两个上限常量和开关。验证：回归脚本 `--n 200` 成功 372 以上，对改动前基线成功与否翻转的只有 design D7 列出的那几对，对应与方向不同的也只有列出的。
- [x] 3.2 端点检查被拒时写 `notes`（原先静默返回）：最远距离、门槛（尺度×0.15）。验证：汇 的 氵 套 润 的候选 `log` 里有「端点：…最远 … 超过 …」。

## 4. 验证

- [x] 4.1 全量回归（`--n 0`）对改动前基线（main 的代码跑全量）：与基线可比的 9717 对里成功 9323 → 9310，变为失败 14（氵 10、旁 1、享 3）、变为成功 1（抑→仰）、对应不同 3（下标整体移位）、方向不同 4、与产物一致性变化 2（汁、汇 的 氵 → 滩）；时→㬚、喝→偈 等与基线相同。验证：报告 `data/tmp/template-transfer-regression-outlineonly-20261211-all.json`、基线 `…-baseline-20261211-all.json`，数字与归因写在 results 第 2 节。
- [x] 4.2 `pnpm test` 开关两种状态 291／293；不过的两条是环境问题（`stroke-prior` 的路径断言在 worktree 里必败；`rejected-splits` 的 齉 读存档候选），改动前的代码在同一环境下同样不过。按旧画法写的断言改了四处：`component-roundtrip`（部件中线＝现量）、`rejected-splits`（馥／馧 改看重建结果）、`folded-contour-templates.json` 夹具重冻（补笔名、中线换成现量的）、`production.test`（`withMedians`）；前两个文件与 `production.test` 的输出与改动前逐字相同。验证：差异清单见 results 第 4 节。
- [x] 4.3 演练（内存里，不写 data）：抽样 400 对，来源未刷新与已刷新（中线按轮廓量重算、记 `median_replaced`）两种状态下，模板（中线、笔名、切刀）与迁移结果（是否采用、对应的区域、各笔方向、切出的笔画）逐对相同。验证：400／400。

## 5. 文档与依赖

- [x] 5.1 recompute-medians-from-outline：tasks 7.1 指向本 change 并勾选；results 16 末尾补一句，并把 design D7 的四类不一致记成后续样例；README 质量规则补一句「模板中线与目标区域的中线都按轮廓量现量后再比」。验证：`openspec validate --all` 通过，文档 `git diff` 只多这几句。
