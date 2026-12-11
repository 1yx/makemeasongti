# Tasks

## 1. 写法定位抽成共用模块

- [x] 1.1 从 `scripts/candidate-inspection/tier1-radical-forms.mjs` 抽出定位逻辑（`isRadicalForm`、`locate`、`VARIANTS`、`SIMPLE`、`LABELS`）到 `scripts/candidate-inspection/` 下可导入的模块，分组脚本改为引用；验证：重跑分组脚本，`data/tmp/tier1-radical-forms.json` 与前 20 组字表和改动前逐字相同
- [x] 1.2 给共用模块加单测（新文件 `app/test/radical-forms.test.mjs`）：扌／手、忄／心、火／灬 按部件字分开，⻊ 的私用区 id、月底位的肉形归「月」、部首本字、部首藏在下一层、定位不到返回空；验证：各用例通过
- [x] 1.3 单一种写法的键认出变体部件（规格「单一种写法的部首，部件是变体」）：实字部件自己的 kRSUnicode 号等于本键时认作本写法（去掉繁简标签表那道门，全量回归把关）；不是字的部件（私用区、部首补充区，如雨字头）列进条目的 `ids`；阝 的两个号改正（康熙 163 是 邑、170 是 阜，现有脚本把左 阝 当 163，队 阵 阳 与 邓 邦 那 共 77 个已验收字落在退回里）；多种写法的键不补变体（慕、才 保持 `null`）；验证：单测加 雷（雨字头）、玩（王 对 玉）、队（左 阝）、邓（右 阝）四例；重跑全部已验收字，单一种写法的键里「有部件却没认出来」的从 273 降到 0（剩下列出原因），`null` 仍是 18 个，分组脚本原有产物逐字不变

## 2. 清单加归部与写法条目

- [x] 2.1 导出脚本读入库切片，为每个已验收字算部首键（号不带撇号就是号，带撇号是「号-0」，多值取第一个，切片里没有就报错）；验证：`app/test/site-manifest.test.mjs` 里 红 的 `radical` 为 `"120-0"`、素 为 `"120"`、衔 为 `"144"`，去掉切片里某字后导出报错
- [x] 2.2 按键与写法把全部已验收字分组，生成写法条目：只有一种写法的条目等于键，多种写法的为「号-1」「号-2」……（已验收字数降序、部件字码点升序）；每个字的 `form`——单一种写法的键一律归该条目，多种写法的键判断不了时为 `null`；条目带 `ids`（同写法的全部部件 id，含变体部件）；验证：单测 忄 `"61-1"`／心 `"61-2"`（悄、想）、火 `"86-1"`／灬 `"86-2"`（灯、煮）、口 只有一条 `"30"`（品）、月 一条且 `ids` 含 U+E0D2（肯、脸 同一条）、一个定位不到的字 `form` 为 `null` 而 `radical` 保留
- [x] 2.3 `components` 改为由写法条目生成（按号、写法序号排序），每条带 `radical`、`form`、`ids`，样本字挑选与切字形逻辑沿用，切不出的报告缺失；写死的 `DEFAULT_COMPONENTS` 退役；验证：单测条目数等于有已验收字的写法数（当前约 224），每条 `source` 的 `parts` 在 `stroke_numbers` 上都等于该条目的某个 `ids`
- [x] 2.4 schema 保持 1（原定升到 2，2026-12-11 用户改为不升，design D7 修订），`characters` 按码点排序，重导出 `build/site-manifest.json`；验证：`node scripts/build/export-site-manifest.mjs --check` 通过，`pnpm test` 开关两种状态全绿，清单里 `schema` 为 2 且每个已验收字都有 `radical`

## 3. 一致性与文档

- [x] 3.1 一致性测试：一级已验收字的 `form` 与分组脚本输出里的（部首号, 写法）组逐字对照，`form` 为 `null` 的恰是分组脚本标为定位不到的字；验证：测试通过
- [x] 3.2 results 记录规模与名单（号／键／写法条目数、定位不到的字数、康熙与现代字典归部不同的字的名单），更新 README、STRUCTURE、RADICALS.md 里「站点清单」与「部首的两个来源」；验证：文档里的数字与重导出的清单一致

## Workflow follow-up

- 站点仓库的变更 `radical-membership-by-manifest` 合入后，用这份带 `radical`／`form` 的清单（schema 仍是 1）跑一次 `pnpm build:radicals`，把三页（辶、月、贝）的字数变化记进本变更的 results。
