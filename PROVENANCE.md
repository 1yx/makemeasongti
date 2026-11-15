# PROVENANCE — makemeasongti 第三方材料台账

> 获取日期：2026-11-15。来源陈述与已验证事实分开记录；最终数据集许可尚未定案。

## wenjin/（文津宋体 TTF，P0/P2/P3）

- 来源：[takushun-wu/WenJinMincho](https://github.com/takushun-wu/WenJinMincho)，获取时记录为 v2.100；本轮已核对三文件 name 表均为 Version 2.100，哈希见数据报告；对应下载 URL 及发布文件一致性待补。
- 构成：思源宋体、GlyphWiki 与修改版 Kage 引擎；上游说明字形主要按中国大陆地区标准呈现。
- 许可：[SIL OFL 1.1 原文与版权声明](https://github.com/takushun-wu/WenJinMincho/blob/main/LICENSE.md)。需将原文随内部存档保留。
- 用途：描字底图与自动重皮字形来源。
- 本轮复验：P0 单文件覆盖 GSC 8,105 字，三文件 unitsPerEm 均为 1000；历史记录中 13 个敏感字目验符合 G 源，不代表全表字形均经规范核对。
- 待确认：批量提取并发布可复用轮廓数据库的许可边界。OFL 对普通图形作品的说明不能直接替代此项判定，见 [OFL FAQ](https://openfontlicense.org/ofl-faq/)。
- 发布计划：最终发布包排除原始 TTF；若公开 vendor 本身，则属于字体再分发，须遵守相应条件，不能仅称其为“内部存档”而免除义务。

## makemeahanzi-medians/（6,834 字 JSON）

- 获取来源：记录为 hanzi-writer-data@2.0.1 npm 包，逐字提取 medians；需补包下载地址、完整性信息与提取记录。
- 上游：[skishore/makemeahanzi](https://github.com/skishore/makemeahanzi)，其 graphics 数据来源包括 Arphic KaitiM 与 UKai，见 [COPYING](https://github.com/skishore/makemeahanzi/blob/master/COPYING)。
- 许可：[Arphic Public License](https://github.com/skishore/makemeahanzi/blob/master/APL/english/ARPHICPL.TXT)。需保留原文与修改声明；允许衍生不等于允许统一改为 CC BY 4.0，派生物义务在发布前明确。
- 用途：已有字的切分向导；最终数据可能保留或修改上游 medians。
- 本地检查：6,834 文件均属 GSC，缺 1,271 字；其中 18 字的 median 数量与当前 TSV 笔数不符，尚不能据此认定上游错误。

## tsv/（通用规范汉字笔顺表 8,105 字）

- 获取来源：52pojie 论坛帖 4# 楼 iShareOne 分享的网盘转载；原始帖子及下载 URL 待补。
- 声称依据：教育部《通用规范汉字笔顺规范》（GF 0023-2020）。官方原件来源及转录核对记录待补。
- 许可状态：当前持有的是第三方整理文件；官方规范与转载整理成果的性质须区分，不直接断言该文件无版权。
- 用途：笔数与五类笔顺码核对基线；转录核对前不称其为已验证的官方数据。
- SHA-256：`7b63722ad80808a83a0b78ae8514c0913ebd79a726dc5b1835ca5414daa6e575`（本地复核一致）。
- 本地检查：8,105 字无重复，笔顺码长度均等于笔数；哈希和内部一致不证明转录正确。

## gsc/（一/二/三级字表）

- 获取来源：记录为 ben-hua/general_standard_chinese（Apache-2.0），整理自国务院《通用规范汉字表》（2013）；需补来源 URL、版本和原许可证/NOTICE（如有）。
- 许可状态：区分官方字表内容与第三方整理仓库的许可义务，不以官方来源直接忽略后者。
- 用途：字清单与分层。
- 本地检查：3,500 / 3,000 / 1,605 字，共 8,105 字无重复；其中 196 个非 BMP 字符（以码位 > U+FFFF 计）。

## 复核入口

数据与文件检查见 `scripts/data-validation/`；字体复核见 `scripts/font-validation/`。检查报告不能替代许可适用范围判定或官方原件转录核对。
