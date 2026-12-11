# PROVENANCE — makemeasongti 第三方材料台账

> 获取日期：2026-11-15。来源陈述与已验证事实分开记录；最终数据集许可尚未定案。

## wenjin/（文津宋体 TTF，P0/P2/P3）

- 来源：[takushun-wu/WenJinMincho](https://github.com/takushun-wu/WenJinMincho)，获取时记录为 v2.100；本轮已核对三文件 name 表均为 Version 2.100，哈希见数据报告；对应下载 URL 及发布文件一致性待补。
- 构成：思源宋体、GlyphWiki 与修改版 Kage 引擎；上游说明字形主要按中国大陆地区标准呈现。
- 许可：[SIL OFL 1.1 原文与版权声明](https://github.com/takushun-wu/WenJinMincho/blob/main/LICENSE.md)。需将原文随内部存档保留。
- 用途：描字底图与自动重皮字形来源。
- 发布计划：最终发布包排除原始 TTF；若公开 vendor 本身，则属于字体再分发，须遵守相应条件，不能仅称其为“内部存档”而免除义务。

## makemeahanzi-medians/（6,834 字 JSON）

- 获取来源：记录为 hanzi-writer-data@2.0.1 npm 包，逐字提取 medians；需补包下载地址、完整性信息与提取记录。
- 上游：[skishore/makemeahanzi](https://github.com/skishore/makemeahanzi)，其 graphics 数据来源包括 Arphic KaitiM 与 UKai，见 [COPYING](https://github.com/skishore/makemeahanzi/blob/master/COPYING)。
- 许可：[Arphic Public License](https://github.com/skishore/makemeahanzi/blob/master/APL/english/ARPHICPL.TXT)。需保留原文与修改声明；允许衍生不等于允许统一改为 CC BY 4.0，派生物义务在发布前明确。
- 用途：切分向导和笔画对应参考。当前自动生成流程从文津逐笔轮廓重新计算中线。
- 当前自动流程在笔数不符时使用该中线评估补桥／删桥及笔顺方向；笔数正确但粗骨架匹配不确定时，也可用于对应参考，须进入既有匹配门槛。输出轮廓和新中线仍由文津轮廓生成。候选与后续修桥草稿的 `reference` 保留实际参考文件 SHA-256；“厂”已接入此回退，尚待人工验收。此用途仍需核实上游派生物许可义务。
- 本地检查：6,834 文件均属 GSC，缺 1,271 字；其中 18 字的 median 数量与当前 TSV 笔数不符，尚不能据此认定上游错误。

## tsv/（通用规范汉字笔顺表 8,105 字）

- 获取来源：52pojie 论坛帖 4# 楼 iShareOne 分享的网盘转载；原始帖子及下载 URL 待补。
- 声称依据：教育部《通用规范汉字笔顺规范》（GF 0023-2020）。官方原件已获取：`vendor/standards/gf-0023-2020.pdf`（581 页扫描件，无文字层），来源 [hanzi-chai/strokes G 目录](https://raw.githubusercontent.com/hanzi-chai/strokes/main/G/gf-0023-2020.pdf)，SHA-256 `0ff0890afc34c5e486edeebafb05350dec69a7bf0d1d75044d7d3f7b722ec3d0`。视觉 OCR 抽样 40 字与 TSV 未见转录错误（全部不一致可归因于 OCR 误读且 TSV 与部件结构一致），抽样约 0.5%，全量校勘仍待完成，见 [standards-verification](scripts/standards-verification/report.json)。
- 许可状态：当前持有的是第三方整理文件；官方规范与转载整理成果的性质须区分，不直接断言该文件无版权。
- 用途：笔数与五类笔顺码核对基线；转录核对前不称其为已验证的官方数据。
- SHA-256：`7b63722ad80808a83a0b78ae8514c0913ebd79a726dc5b1835ca5414daa6e575`（本地复核一致）。
- 本地检查：8,105 字无重复，笔顺码长度均等于笔数；哈希和内部一致不证明转录正确。
- 新增对照：hanzi-chai 0.4.0 发布快照递归展开的 8,105 字笔数与五类码全部匹配本 TSV。两者可能共有上游依据，不能将此视为官方原件的独立校勘。

## gsc/（一/二/三级字表）

- 获取来源：记录为 ben-hua/general_standard_chinese（Apache-2.0），整理自国务院《通用规范汉字表》（2013）；需补来源 URL、版本和原许可证/NOTICE（如有）。
- 许可状态：区分官方字表内容与第三方整理仓库的许可义务，不以官方来源直接忽略后者。
- 用途：字清单与分层。
- 本地检查：3,500 / 3,000 / 1,605 字，共 8,105 字无重复；其中 196 个非 BMP 字符（以码位 > U+FFFF 计）。

## makemeahanzi-tool/（上游矢量拆笔工具）

- 当前生产切口默认 `straight`，直接保留原生拆笔；旧档案显式用 `rounded` 才执行补帽，既有验收文件不批量重写。
- 本地补帽适配新增保留精度模式：不执行上游整条笔画坐标取整，补帽形状仍沿用上游算法；未修改 vendor 文件。生产／修桥默认 `cap_precision: native`，已验收“珌”草稿记录 `legacy_integer`，实验默认行为保留。

- 来源：[skishore/makemeahanzi 的 tool 分支](https://github.com/skishore/makemeahanzi/tree/tool)，本地提交 `5a7889405a5dcfb4bd74f289db1d9bc4fe59abb2`；存档目录为 `vendor/makemeahanzi-tool/`。
- 用途：桥分类与配对、原生矢量拆笔、笔端补全、Voronoi 自动中线；共用适配层为 `scripts/upstream-vector-validation/tool.mjs`。未改动 vendor 源码，适配层对 Voronoi 采样坐标做小数点后 6 位的精度归一化。
- 许可状态：工具代码、内置第三方库、附带字体与数据须分别核验；不能直接把 Arphic 数据许可视为全部代码许可。采用代码及发布依赖的许可与署名仍待整理。
- 本地验证：原始自动建议不能保证笔数与形状正确；“珌”经人工修桥后形成已验收单字，桥关系及模板来源保存在 `data/bridges/` 和 `data/reviewed/`。
- 本地适配另支持 `preserve_bridges`：对用户确认需保持平直的切口，相邻笔画采用拆分后的原生轮廓，跳过通用补帽。早期用于“丁”的横／竖钩交接。当前自动与手动桥默认使用直线切口，旧版圆帽模式仍可显式指定。

## hanzi-chai/ 与 hanzi-chai-repertoire/（源码与实际字库）

- 源码来源：[hanzi-chai/hanzi-chai.github.io](https://github.com/hanzi-chai/hanzi-chai.github.io)，本地提交 `f5a8c42fe93adc218014d22499f18d62449d5fc2`，位于 `vendor/hanzi-chai/`。
- 字库来源：[官网 0.4.0 发布快照](https://chaifen.app/data/0.4.0/repertoire.json.deflate)，2026-11-15 下载到 `vendor/hanzi-chai-repertoire/repertoire.json.deflate`。实时 API 的 TLS 请求失败，因此本轮核验的是发布快照，不声称它等于实时数据库的最新内容。
- 文件大小：1,411,876 字节；SHA-256：`2e73ecd9b0eecbff71a322180e676064a145cd4d0f764d2b2b69653cae9cee38`。与 `../wubi` 已缓存字库字节哈希相同。
- 内容：126,633 条记录，包含基本部件、衍生笔画引用、拼接部件、复合体、全等字形，以及地区标签和 `order` 笔顺穿插描述。几何是骨架曲线，不是文津逐笔闭合轮廓。
- 用途：GSC 部件树、部件倒排索引、逐笔类型与引用来源、整字笔顺组合及模板对应；不直接将通用骨架坐标当作文津字形位置。
- 本地核验：GSC 8,105 字（含 196 个非 BMP）全部可递归展开，笔数和五类码全部匹配本地 TSV；原缺上游 medians 的 1,271 字均有结构和笔画类型序列线索，尚未因此生成文津中线或轮廓。上一轮 31 个目标均明确描述为“左部件 + 必”。
- 处理留痕：按上游地区优先级回退依赖标签；“弔”中 `弓[3]` 的越界引用按上游规则跳过并记录。使用当前源码的 41 种笔画默认分类器；细节与哈希见 [核验报告](scripts/chai-repertoire-validation/README.md)。
- 许可状态：源码 `package.json` 标记 `GPL-3.0-only`；实际字库的数据许可与派生使用条件尚未单独核实，不能仅凭源码许可推定数据许可。最终采用的代码、数据及衍生物须分别明确。

## wubi 部件分组参考（相邻本地项目）

- 来源：`../wubi` 的 `/api/radical-chars?pua=U%2BF08A` 及只读数据库查询；本轮未修改该项目或数据库。
- 用途：核对用户指定 31 字都属于“必”分组，作为批量迁移样本的分组依据；该页面实际另有“泌、秘、铋”，本轮不追加。
- 几何边界：wubi 的黑体部件匹配数据未用于文津轮廓定位；迁移输入从文津 P0/P2 提取。
- 记录：分组快照、字体哈希、模板哈希和结果见 `scripts/radical-transfer-validation/`。模板来自本项目已验收的“珌”，30 个新目标均未人工验收；结果仅覆盖“必”部件的五笔，不是完整单字产物。

## Unihan 18.0.0 的 kRSUnicode 切片（一级字部首分组）

- 来源：[Unihan.zip 18.0.0](https://www.unicode.org/Public/18.0.0/ucd/Unihan.zip) 里的 `Unihan_IRGSources.txt`。2026-12-11 从 `https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip` 取得（当时 latest 即 18.0.0；版本化地址同日核对，大小一致）。压缩包 8,340,649 字节，SHA-256 `4c93ea9c1f636451729a840978f1667a53886af37ba854fdcce109721c63d43e`；`Unihan_IRGSources.txt` 文件头 Date 2026-07-31、Unicode Version 18.0.0，13,379,351 字节，SHA-256 `e2c484cd22b54f7e0ce896ebb02f33e092b92325accf0fd55e0e14e3863869eb`。
- 入库切片：`scripts/candidate-inspection/inputs/unihan-18.0.0-kRSUnicode.txt`——目录里每个有 `kRSUnicode` 的字（8,131：GSC 8,105 加 26 个非 GSC 回归字）的原行，按码点升序，保留 Unihan 文件头的版权与条款声明；195,693 字节，SHA-256 `eca02a122134322c32cfd85e542d59765551ff0f846d41afc24a517bfd25dff1`。
- 生成与核对：`node scripts/candidate-inspection/tier1-radicals.mjs --slice <Unihan_IRGSources.txt> --zip <Unihan.zip>` 重做切片；`node scripts/candidate-inspection/tier1-radicals.mjs` 生成分组到 `data/tmp/tier1-radicals.json`（不入库），`--check` 与现成的分组比对；`app/test/tier1-radicals.test.mjs` 守着切片与分组。
- 用途：一级 3,500 字按 `kRSUnicode` 第一个值的康熙部首号分组，供 `tier1-radical-forms.mjs` 再落到目录里的部件写法与位置。2026-12-06 的那份分组当初由会话里临时下载的 18.0 生成，原件与脚本都没入库；现在可从仓库复现，按 18.0 重跑与那份逐字相同（206 个部首号、3,500 字）。撇号（部首的简化形式）按字记进每组的 `marks`。
- 不用的：`kRSKangXi`（《康熙字典》归部，Unicode 15.1 起移出 Unihan）；`vendor/makemeahanzi-tool/public/unihan/` 里是 8.0 版旧文件，没有 `kRSUnicode`，不要拿它核对。
- 许可：Unicode License（文件头指向 <https://www.unicode.org/terms_of_use.html>）。切片保留原文件头的版权与条款声明，分发时随带；来源与哈希同时写在切片的文件头里。

## hanzi-chai/font 与 strokes（辅助字形及规范线索）

- [font](https://github.com/hanzi-chai/font)：本地 `vendor/font/`，README 说明基于思源黑体／宋体定制 Chai Sans / Chai Serif，提供 PUA 字形；两个 UFO 各有 340 个字形。可辅助展示不成字部件，尚未接入管线，不替换文津作为最终轮廓来源。仓库 LICENSE 为 SIL OFL 1.1，保留字体名为 `Chai`；实际采用时另记文件版本与哈希。
- [strokes](https://github.com/hanzi-chai/strokes)：本地已有 `vendor/strokes` 的资料目录副本。GF 0023-2020 的 581 页原件已存档到 `vendor/standards/gf-0023-2020.pdf`，并已抽样核对 40 字，来源和哈希见上文 TSV 条目。
- 后续按需核对 GF 0023-2020，并获取或核对 GF 2001-2001、GF 0014-2009 等原件，记录实际来源、哈希和校勘范围。各文件的来源与适用条件分别处理，不把资料仓库的汇总身份当作统一授权。

## 其他 hanzi-chai 团队参考仓库

已阅读下列仓库的 README；其中 `libchai-ziyuan`、`DictLinglong` 无根 README，另查看目录与源码确认用途。`docs`、`api` 保留作直接参考，其余本节项目因未采用已于 2026-11-15 从 `vendor/` 移除，以下保留用途评估记录。除上述字库检查外，尚未把这些项目的代码或数据接入生产。

| 仓库 | 当前用途判断 |
|---|---|
| `docs`、`api` | 部件、字形与接口模型的参考；接口源码不等于已取得完整字库 |
| `pychai`、`hanzi-chai-yima` | 旧版拓扑算法、自定义分析器示例 |
| `characters`、`diagram` | 拼音／字符证据及部件图册展示的辅助参考 |
| `dictionary`、`DictLinglong` | 词频及词库，暂不参与拆笔 |
| `libchai`、`libchai-smdc`、`libchai-snow`、`libchai-ziyuan`、`libchai-ud` | 输入法编码与优化，暂不采用 |
| `box`、`sentence`、`typewriter` | 输入方案测评及练习，暂不采用 |
| `GGA.jl` | 本地仅有简短说明，未发现可复用的算法实现 |

同期移除未采用的 `hanzi-font-deconstructor` 研究仓库和冗余的 `hanzi-writer-data` 克隆；实际使用的 `makemeahanzi-medians/`、上游矢量拆笔工具及全部验证输入与报告保留。该清理不改变已有 medians 的来源陈述与许可待核验项。

## 发布材料快照（docs/licenses/）

- 2026-11-16 从上游仓库获取并存档：文津 OFL 1.1 原文（`wenjin-OFL-1.1.md`，含保留字体名）、Arphic Public License（`ARPHICPL.TXT`）、makemeahanzi COPYING（`makemeahanzi-COPYING.txt`）。哈希随文件入库；派生物许可选择仍待定案。hanzi-chai 源码为 GPL-3.0-only（package.json 复核），字库数据许可仍待单独核实。

## 复核入口

数据与文件检查见 `scripts/data-validation/`；字体复核见 `scripts/font-validation/`；实际字库展开及部件迁移分别见 `scripts/chai-repertoire-validation/`、`scripts/radical-transfer-validation/`。检查报告不能替代许可适用范围判定或官方原件转录核对。
