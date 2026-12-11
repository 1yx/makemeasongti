# RADICALS — 部件与部首的来源

> 本页记录「偏旁部首」在本仓库里的来源：哪个来源回答哪个问题、落在哪些文件、用在哪里，以及按不同口径算出的字表为什么不一样。各组字数取自对应文件的快照（`tier1-radical-forms` 为 2026-12-09），纟 的几种口径为 2026-12-11 核对。

## 一览

| 来源 | 回答的问题 | 落在哪 | 用在哪 |
|---|---|---|---|
| hanzi-chai 拆字字库（chaifen.app 0.4.0 快照） | 这个字由哪些部件拼成、每一笔归哪个部件、引用了哪个来源字 | `data/catalog.json` | 生成时的部件模板、左右来源、嵌套模板；站点清单里的笔归属 |
| Unihan `kRSUnicode`（康熙部首号） | 这个字归哪个部首 | `data/tmp/tier1-radicals.json` → `data/tmp/tier1-radical-forms.json` | 审查页的部首字表、按部首重刷的字表 |
| 相邻项目 `../wubi` 的部首分组 | 某个部件分组（如「必」）有哪些字 | `scripts/radical-transfer-validation/wubi-reference.json` | 只用来核对迁移样本，不参与几何 |
| 站点自带的部首清单 | 站点有哪几个部首页 | `scripts/build/export-site-manifest.mjs` 的 `DEFAULT_COMPONENTS` | `build/site-manifest.json` |

前两个是主要来源，回答的是两个不同的问题：一个是「这个字由什么拼成」，一个是「这个字归哪个部首」。

## 1. 结构部件：hanzi-chai 的拆字字库

- **是什么**：[chaifen.app 0.4.0 发布快照](https://chaifen.app/data/0.4.0/repertoire.json.deflate)，共 126,633 条记录，本地在 `vendor/hanzi-chai-repertoire/repertoire.json.deflate`（被 Git 忽略，记哈希）。内容是部件树（⿰⿱ 等操作数结构）、逐笔的类型与引用来源、部件之间的笔顺穿插。来源与许可见 [PROVENANCE.md](PROVENANCE.md)。
- **怎么进仓库**：`scripts/production/prepare.mjs` 把 GSC 8,105 字逐个展开，写进 `data/catalog.json`：
  - `characters[char].components`：被包含的部件（含自身），由操作数递归得到；引用来源不一定是被包含部件（王 引用 三 但替换全部笔画），所以另列
  - `characters[char].dependencies`：展开时引用到的来源字（`repertoire.closure`）
  - `characters[char].sequence`：逐笔的 `[笔名, 所属叶子部件, 下标]`
  - `models[char].glyph`：这个字的操作数结构（`identity`、`derived_component`、`compound`、`spliced_component`），生成器按它找部件模板
  - `inverted[部件]`：部件 → 含它的字，倒排
  - `fallbacks`、`skipped_references`：地区标签回退、越界引用跳过的留痕（弔 中 `弓[3]`），按上游规则处理、不静默
- **用在哪**：
  - 生成：`app/server/candidates.mjs` 的 `componentFor` / `automaticComponentsFor` 按操作数找已验收的来源字取部件模板；左右部件分别匹配；独体字也可从结构字的对应局部取模板（见 [TSD.md](TSD.md)）。
  - 站点清单：`export-site-manifest.mjs` 用 `models[*].glyph` 定每一笔归哪个顶层部件（⿰ 字的左操作数就是部首）。不能直接用 `sequence`，它标的是叶子部件（扌 是 E413 加 提），会让高亮的部首缺笔。
  - 笔数与五类笔顺码与本地 TSV 全量一致（8,105 字），以两者为准，不采用 makemeahanzi medians 的笔数。
- **不做什么**：hanzi-chai 的通用骨架坐标不当作文津字形的几何位置，只取结构。

## 2. 部首分组：Unihan kRSUnicode

- **是什么**：Unihan 18.0 的 `kRSUnicode`，康熙 214 部首；一个字有多个值时取第一个。一级 3,500 字按它分组，206 个部首按字数降序，结果在 `data/tmp/tier1-radicals.json`（不入库；生成办法见 [GLYPHS.md](GLYPHS.md)）。
- **按写法再分**：`scripts/candidate-inspection/tier1-radical-forms.mjs` 在按部首号分组的基础上，把每个字的部首落到目录（hanzi-chai）里与该部首号对应的部件写法上——氵／水、扌／手、忄／心、讠／言、纟／糸、刂／刀、⻊／足、犭／犬、饣／食、衤／衣、礻／示、罒／网、火／灬、月（肉部）／月（月部）……——206 个部首号拆成 224 种写法，并记写法所在的位置（⿰0 左、⿱1 底、本字、嵌套在下一层）。
- **产出**（都在 `data/tmp`，不入库）：
  - `tier1-radical-forms.json`：全部分组
  - `tier1-top20-radical-forms.charList.txt`：按写法排名的前 20 组，一行一组：扌187 氵183 口175 木149 艹122 亻121 月(肉)74 讠74 纟73 土66 辶66 忄63 女58 钅58 日52 虫52 心50 贝49 宀48 火43
  - `tier1-top20-radical-forms.outstanding.charList.txt`：上面 20 组里未验收的字，三行（人工退回／过期／待定）
- **用在哪**：审查页 URL 的 `charList` 参数直接吃这些行；按部首重刷已验收产物中线用的字表也从这里来（如 `data/tmp/rerun-moon-shell-20261208.charList.txt`：月 74 + 9、贝 49、辶 66）。
- **只用分组，不用几何**：部首号只决定一个字归哪一组，不参与轮廓定位。

## 3. 次要来源

- **`../wubi` 的部首分组**：`/api/radical-chars?pua=U%2BF08A` 与只读数据库查询（黑体部件匹配）。只用来核对 31 个迁移样本都属于「必」分组，快照在 `scripts/radical-transfer-validation/wubi-reference.json`；不修改该项目，黑体匹配位置不当作宋体坐标。
- **站点自带的部首清单**：chinese-typing-practice.com 的 `data/radicals/radicals.json` 列了 20 个部首，`export-site-manifest.mjs` 的 `DEFAULT_COMPONENTS` 再按一级字的康熙部首排名补到 27 个（\uE0C6 是 足 的左边写法，\uE09E 是竹字头，灬 单独一页）。它只决定站点有哪几个部首页；每页里列哪些字、高亮哪几笔，仍按上面第 1 条的 hanzi-chai 操作数结构。

## 两份口径算出的字表不一样

以纟为例（一级字）：

| 口径 | 字数 | 说明 |
|---|---:|---|
| catalog 里含「纟」部件 | 77 | 多出 药、蕴、辫、哟——它们在 hanzi-chai 里含 纟，但康熙部首是 艸、辡、口；不含 素、索、累、系、紫、絮、繁、紊、紧——它们含的是底下的 糸 |
| kRSUnicode 纟部首、写作 纟（左） | 73 | `tier1-radical-forms.charList.txt` 第 9 行 |
| 纟部重刷字表 `rerun-si-20261208.charList.txt` | 81 | 当时审查页用的清单：上面 73 字里的 72 个（绅 不在）加上 糸（底）写法的 9 个（素 索 累 系 紫 絮 繁 紊 紧） |

所以「纟部字表 81 字全部通过」是按重刷字表说的；按 catalog 部件口径，药、蕴、辫、哟 不属于这一组，按康熙部首它们也另有归属。查一个字属于哪一组，先问清楚要的是结构还是部首。

## 相关文件

- `scripts/production/prepare.mjs`：字库快照 → `data/catalog.json`
- `app/lib/repertoire.mjs`：字库快照的读取与展开
- `scripts/candidate-inspection/tier1-radical-forms.mjs`：部首号 → 部件写法分组
- `scripts/build/export-site-manifest.mjs`：站点部首页清单（笔归属、部首页列表）
- `scripts/chai-repertoire-validation/`：字库快照的核验报告
- [GLYPHS.md](GLYPHS.md)：各字表的位置与数量；[PROVENANCE.md](PROVENANCE.md)：来源与许可
