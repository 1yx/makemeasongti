# RADICALS — 部件与部首的来源

> 本页记录「偏旁部首」在本仓库里的来源：哪个来源回答哪个问题、落在哪些文件、用在哪里，以及按不同口径算出的字表为什么不一样。各组字数取自对应文件的快照（`tier1-radical-forms` 为 2026-12-11，站点清单为同日重导出的 3,785 个已验收字），纟 的几种口径为 2026-12-11 核对。

## 一览

| 来源 | 回答的问题 | 落在哪 | 用在哪 |
|---|---|---|---|
| hanzi-chai 拆字字库（chaifen.app 0.4.0 快照） | 这个字由哪些部件拼成、每一笔归哪个部件、引用了哪个来源字 | `data/catalog.json` | 生成时的部件模板、左右来源、嵌套模板；站点清单里的笔归属 |
| Unihan `kRSUnicode`（康熙部首号） | 这个字归哪个部首 | `scripts/candidate-inspection/inputs/unihan-18.0.0-kRSUnicode.txt`（切片）→ `data/tmp/tier1-radicals.json` → `data/tmp/tier1-radical-forms.json` | 审查页的部首字表、按部首重刷的字表；站点清单的归部键（`site-manifest-radical-classification`，已实现） |
| 相邻项目 `../wubi` 的部首分组 | 某个部件分组（如「必」）有哪些字 | `scripts/radical-transfer-validation/wubi-reference.json` | 只用来核对迁移样本，不参与几何 |
| 写法条目（本仓库导出） | 站点每个部首写法页：列哪些字、高亮哪几笔、页首大字 | `scripts/build/export-site-manifest.mjs` → `build/site-manifest.json` 的 `characters[char].radical／form` 与 `components[]` | chinese-typing-practice.com 的部首页；站点开哪几页仍由它的 `data/radicals/radicals.json` 决定 |

前两个是主要来源，回答的是两个不同的问题：一个是「这个字由什么拼成」，一个是「这个字归哪个部首」。**更细的拆分必须两个来源一起处理**：kRSUnicode 给部首号和部首的简化形式，写法的位置（在左、在底、本字、嵌套）来自 hanzi-chai 的结构，单靠任何一方都分不全（见第 2 节）。站点清单（schema 仍是 1、只加字段）就是这两个来源合起来的产物：归部取 kRSUnicode 的号＋撇号，同一号下的几种写法按 hanzi-chai 的部件字拆成条目（见下文「站点清单」）。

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
  - 站点清单：`export-site-manifest.mjs` 用 `models[*].glyph` 定每一笔归哪个顶层部件（⿰ 字的左操作数就是部首）；部首藏在某个顶层部件里的字（能 的月形、质 的 贝）沿定位的路径把藏它的部件拆到部首所在的那一层，同一层同写法的几处一起拆（弱 的两个弓），2026-12-12 起。不能直接用 `sequence`，它标的是叶子部件（扌 是 E413 加 提），会让高亮的部首缺笔。站点按「笔画的 `parts` 在条目的 `ids` 里」高亮。
  - 笔数与五类笔顺码与本地 TSV 全量一致（8,105 字），以两者为准，不采用 makemeahanzi medians 的笔数。
- **不做什么**：hanzi-chai 的通用骨架坐标不当作文津字形的几何位置，只取结构。

## 2. 部首分组：Unihan kRSUnicode

- **是什么**：Unihan 18.0 的 `kRSUnicode`，康熙 214 部首；一个字有多个值时取第一个。一级 3,500 字按它分组，206 个部首按字数降序，结果在 `data/tmp/tier1-radicals.json`（不入库；由 `scripts/candidate-inspection/tier1-radicals.mjs` 从入库的 18.0 切片 `scripts/candidate-inspection/inputs/unihan-18.0.0-kRSUnicode.txt` 生成，`--check` 核对现成文件，来源、哈希与许可见 [PROVENANCE.md](PROVENANCE.md)）。
- **按写法再分**：`scripts/candidate-inspection/tier1-radical-forms.mjs` 在按部首号分组的基础上，把每个字的部首落到目录（hanzi-chai）里与该部首号对应的部件写法上——氵／水、扌／手、忄／心、讠／言、纟／糸、刂／刀、⻊／足、犭／犬、饣／食、衤／衣、礻／示、罒／网、火／灬、月（肉部）／月（月部）……——206 个部首号拆成 225 种写法，并记写法所在的位置（⿰0 左、⿱1 底、本字、嵌套在下一层）。定位规则只有一份，在 `scripts/candidate-inspection/radical-forms.mjs`（站点清单导出共用）：严格规则（位置变体表、阝 按位置分 阜 170 左／邑 163 右、肉部写成 月、部首本字），单一种写法的部首号里严格规则认不出的字再认变体部件（玩 的 王 对 玉、雷 的雨字头、靖 的 青 对 靑；多种写法的部首号不补，慕、才 定位不到）。
- **产出**（都在 `data/tmp`，不入库）：
  - `tier1-radical-forms.json`：全部分组
  - `tier1-top20-radical-forms.charList.txt`：按写法排名的前 20 组，一行一组：扌187 氵183 口175 木149 艹122 亻121 月(肉)74 讠74 纟73 土66 辶66 忄63 女58 钅58 日52 虫52 心50 贝49 宀48 火43
  - `tier1-top20-radical-forms.outstanding.charList.txt`：上面 20 组里未验收的字，三行（人工退回／过期／待定）
- **用在哪**：审查页 URL 的 `charList` 参数直接吃这些行；按部首重刷已验收产物中线用的字表也从这里来（如 `data/tmp/rerun-moon-shell-20261208.charList.txt`：月 74 + 9、贝 49、辶 66）。
- **只用分组，不用几何**：部首号只决定一个字归哪一组，不参与轮廓定位。
- **kRSUnicode 的值是「部首号［撇号］.余笔数」**：撇号标的是部首的简化形式——' 是中国简化字形式（纟 对 糸、讠 对 言、鱼 对 魚），'' 是非中国简化形式（竜 对 龍），''' 是第二种非中国简化形式；一个字可归多个部首时用空格列出多个值；余笔数可以是负数。它不标位置。Unihan 18.0 共 103,000 字有值，其中带撇号的 3,878 字、多值的 459 字。
- **所以纟 与 糸，kRSUnicode 自己分得开**：一级字里纟旁的字都是 120'（73 字），底下的 糸 都是 120（9 字：系 素 索 紧 紊 累 紫 絮 繁），与按结构分出的两组逐字相同。但这是「部首的简化形式」对「原形」之别，不是「左」对「底」之别：繁体 紅（糹 在左）与 索（糸 在底）都是 120，鱼 在左（鲜 195'.6）与 鱼 在底（鲁 195'.4）都是 195'。位置（在左、在底、本字、嵌套）只有 hanzi-chai 的结构里有。
- **更细的拆分要两个来源共同处理**：分组文件按部首号分组（纟、糸 同为 120 号，一组 82 字），撇号按字记在每组的 `marks` 里；`tier1-radical-forms.mjs` 再把每个字落到目录里对应部件的写法与位置上（纟 ⿰0 左 73 字、糸 ⿱1 底 9 字），汇报时把两种口径对上。对得上的：纟／糸（120'／120）、讠／言（149'／149）、钅／金（167'／167）、饣／食（184'／184）——这些是部首的简化形式，Unihan 自己分得开。只能靠 hanzi-chai 的：扌／手、氵／水、忄／心、火／灬、刂／刀、⻊／足、犭／犬、衤／衣、礻／示、亻／人——撇号相同，差的是位置。要把一个部首号拆成「写法＋位置」，必须 kRSUnicode 与 hanzi-chai 一起用。
- **kRSKangXi 与 kRSUnicode 的区别**：kRSKangXi 是《康熙字典》的归部与余笔（与 kKangXi 的字典页码位置一致；Provisional；单一值、无撇号；15.0 共 63,697 字），Unicode 15.1 起移出 Unihan。kRSUnicode 是 Unicode 的标准部首笔画数（Informative；以 ISO/IEC 10646 的规范值为主，另列合理 的多归部值；带撇号；18.0 共 103,000 字）。两者都有的 63,697 字里 1,759 字不同：一类是撇号（纟 康熙 120.0、Unicode 120'.0），一类是归部（卫 康熙 5.2、Unicode 26.1；U+27145 康熙 40.19、Unicode 140.19）。项目只用 kRSUnicode。kRSJapanese、kRSAdobe_Japan1_6 也是「号.余笔」形式；部首符号另有专门字符（纟 U+7E9F、⺰ U+2EB0、糸字头 U+2EAF），kRSUnicode 不引用它们。
- **核对时注意**：分组用的 18.0 切片在 `scripts/candidate-inspection/inputs/`，随仓库入库，来源、哈希、许可见 [PROVENANCE.md](PROVENANCE.md)；`vendor/makemeahanzi-tool/public/unihan/` 是 8.0 版旧文件、没有 kRSUnicode，不要拿它核对。要换版本时从 unicode.org 取 `Unihan.zip`（kRSUnicode 在 `Unihan_IRGSources.txt` 里，不在 `Unihan_RadicalStrokeCounts.txt`），用 `--slice` 重做切片、`--check` 看分组变没变。
- **Unihan 另有一列 `kTGH`，专门记录《通用规范汉字表》（2013）里每个字的级别和序号**：值是 `2013:序号`（一是 `2013:1`，不补零），一字一号、单一值，序号 1–8105 不重不漏；级别不另设字段，看序号落在哪一段——1–3500 一级、3501–6500 二级、6501–8105 三级。18.0 共 8,105 字有值，与 `vendor/gsc/gsc_tier_{1,2,3}.txt` 三张字表逐字相同（2026-12-11 核对；kTGH 不补零，与字表里的 `0001` 对比要按数值比）。它在 `Unihan.zip` 的 `Unihan_OtherMappings.txt` 里，仓库里目前没有它的切片。

## 3. 次要来源

- **`../wubi` 的部首分组**：`/api/radical-chars?pua=U%2BF08A` 与只读数据库查询（黑体部件匹配）。只用来核对 31 个迁移样本都属于「必」分组，快照在 `scripts/radical-transfer-validation/wubi-reference.json`；不修改该项目，黑体匹配位置不当作宋体坐标。
- **站点自带的部首清单**：chinese-typing-practice.com 的 `data/radicals/radicals.json` 决定站点开哪几个部首页。以前 `export-site-manifest.mjs` 的 `DEFAULT_COMPONENTS` 写死 27 个部件；`site-manifest-radical-classification` 起清单带全部有已验收字的写法条目（schema 不升，只加字段）（225 个，见下文），站点部首表每条写 `forms[]` 指向清单的条目 id。

## 站点清单与审查工具的分工

2026-12-11 定，原话如下（提案见 `openspec/changes/site-manifest-radical-classification/`）：

> 目前 build 导出到站点的清单，是展示给汉语初学者用的。归部用 Unihan 18.0 的 kRSUnicode 号加撇号，键放在清单里：不带撇号的号就是键，带撇号的是「号-0」。一个号有几种写法的（忄／心、火／灬、扌／手），和 hanzi-chai 搭配拆成多个写法条目，同级放在清单里，从「号-1」起递增。
>
> 而 review 里 .queue-structure 展示的，是我们自己审查用的快速定位小工具，不变：取 GSC 三张字表与目录结构的交集，按操作数和槽位定，⿰ 结构、第 0 槽是某个部件。
>
> 也就是说 衔 字：它归行部（「双人旁」是我对行部的叫法），kRSUnicode 是 144，所以在 build 里只进行部条目「144」，不进钅的「167-0」；但在 review 的 .queue-structure 里，能拆出的三块 彳、钅、亍 都要出现。

「双人旁」通指 彳（60 号），与 衔 的归部无关，只在这里记作用户的叫法，站点上不用。

**清单的口径**（2026-12-11 实现，schema 仍是 1）：`build/site-manifest.json` 里每个已验收字带 `radical`（部首键）、`form`（写法条目）与 `pos`（部首位置单字符串：顶层给 `IDC+index` 如 `⿰0`／`⿱1`，多处如 林 只留首处；嵌套给 `nested`；本字给 `self`；定位不到给 `fallback`），`components[]` 是全部有已验收字的写法条目。按 3,785 个已验收字：206 个号 → 210 个键（21 个带撇号）→ 225 个写法条目，其中 218 个切出了字形（`2 3 6 23 45 103 197-0` 七个只有整字或认不出的字，没有样本，不上清单）。只有一种写法的键条目就是键，字一律归它（未、本 在木页上，不高亮；雷 的雨字头、玩 的 王 认出来照常高亮）；多种写法的键拆成「号-1」「号-2」（忄 `61-1`、心 `61-2`；月 `130-1`、肉 `130-2`；阝 在左 `170`、在右 `163-1`），定位不到的 18 个字 `form` 为 null、不上写法页（今令佥刁刃刍必慕才承拜永求泰罕衷袁裒）。归部全听 kRSUnicode：康熙与现代字典归部不同的 68 个字（产 亲 章 当 将 内 巡……）按 kRSUnicode 换页，名单与规模见 `openspec/changes/site-manifest-radical-classification/results.md`。高亮：条目的 `ids` 是高亮集合，笔画的 `parts` 在 `ids` 里的笔高亮，对认得出的字恰好高亮它自己的部首笔画。部首藏在下一层的字（2026-12-12 起，3,896 个已验收字里 98 个：能 望 肴 质 贰 赖 赢 赣 一类）把藏它的部件拆到那一层后照常高亮，`103` 疋 也因 疑 有了样本；样本字只在高亮恰好是一个部首的字里挑（生 此前取自 甡，切出两个）。

## 两份口径算出的字表不一样

以纟为例（一级字）：

| 口径 | 字数 | 说明 |
|---|---:|---|
| catalog 里含「纟」部件 | 77 | 多出 药、蕴、辫、哟——它们在 hanzi-chai 里含 纟，但康熙部首是 艸、辡、口；不含 素、索、累、系、紫、絮、繁、紊、紧——它们含的是底下的 糸 |
| kRSUnicode 120'（部首 糸 的中国简化形式，即 纟，都在左） | 73 | `tier1-radical-forms.charList.txt` 第 9 行 |
| 纟部重刷字表 `rerun-si-20261208.charList.txt` | 81 | 当时审查页用的清单：上面 73 字里的 72 个（绅 不在）加上 糸（底）写法的 9 个（素 索 累 系 紫 絮 繁 紊 紧） |

所以「纟部字表 81 字全部通过」是按重刷字表说的；按 catalog 部件口径，药、蕴、辫、哟 不属于这一组，按康熙部首它们也另有归属。查一个字属于哪一组，先问清楚要的是结构还是部首。

## 相关文件

- `scripts/production/prepare.mjs`：字库快照 → `data/catalog.json`
- `app/lib/repertoire.mjs`：字库快照的读取与展开
- `scripts/candidate-inspection/tier1-radicals.mjs` 与 `inputs/unihan-18.0.0-kRSUnicode.txt`：Unihan kRSUnicode 切片 → 按部首号分组（撇号进 marks）
- `scripts/candidate-inspection/radical-forms.mjs`：部首写法的定位规则（分组脚本与站点清单导出共用）
- `scripts/candidate-inspection/tier1-radical-forms.mjs`：部首号 → 部件写法分组
- `scripts/build/export-site-manifest.mjs`：站点清单（schema 仍是 1：归部键、写法条目、逐笔归属、部首字形）
- `scripts/chai-repertoire-validation/`：字库快照的核验报告
- [GLYPHS.md](GLYPHS.md)：各字表的位置与数量；[PROVENANCE.md](PROVENANCE.md)：来源与许可
