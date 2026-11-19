# NOTICE — 第三方材料与署名（草案）

> 状态：2026-11-16 起草。最终许可选择待定案；本文件列出已确认的来源义务与待决事项。

## 本仓库产物

`build/gsc_tier_{1,2,3}.txt` 的 `strokes` 为文津宋体轮廓的拆分与重组，`medians` 为本项目生成的中线。

## 直接使用的第三方材料

| 材料 | 用途 | 许可 | 义务摘要 |
|---|---|---|---|
| [文津宋体](https://github.com/takushun-wu/WenJinMincho) v2.100（P0/P2/P3） | 全部字形轮廓来源 | SIL OFL 1.1（原文 `docs/licenses/wenjin-OFL-1.1.md`） | 派生字体须以 OFL 发布并保留版权与保留字体名条款；`strokes` 数据视为字体派生物，倾向随 OFL 或兼容方式发布 |
| hanzi-chai 0.4.0 字库快照 | 部件树、笔顺结构、逐笔类型 | **数据许可未核实**（源码 GPL-3.0-only） | 待核实后明确；不因源码许可推定数据许可 |
| hanzi-chai.github.io 源码 | 字库展开、分类器参考（思路与默认分类表） | GPL-3.0-only | 本仓库重实现（`app/lib/repertoire.mjs`）未直接分发其源码；分发与否的义务待定 |
| makemeahanzi tool 分支 | 矢量拆笔、桥配对、Voronoi 中线算法 | 待核验（仓库 COPYING 见 `docs/licenses/makemeahanzi-COPYING.txt`） | 采用代码的署名与许可义务待整理 |
| makemeahanzi medians（hanzi-writer-data 2.0.1 提取） | 可选参考中线（切分向导／对应匹配） | Arphic Public License（原文 `docs/licenses/ARPHICPL.TXT`） | 参考仅用于匹配评分，不复制轮廓；若最终 medians 保留上游内容则 APL 义务生效 |
| 通用规范汉字表分层（ben-hua/general_standard_chinese_chinese，Apache-2.0 声称） | 目标字集与分层 | 待补原仓库 NOTICE | 字表内容为官方文件，整理仓库义务待补记录 |
| TSV 笔顺表（52pojie 转载） | 笔数与五类码核对基线 | 待定 | 官方规范内容（GF 0023-2020）的转载整理；原件已另行获取存档 |

## 已存档原文

`docs/licenses/`：文津 OFL 1.1、ARPHICPL.TXT、makemeahanzi COPYING。
`vendor/standards/gf-0023-2020.pdf`：官方原件扫描（不入发布包）。

## 发布包排除项

发布包仅含 `build/` 与 schema／文档，排除全部 `vendor/` 原始输入与 `data/` 中间态。

## 待决事项

1. hanzi-chai 字库数据许可核实（阻塞最终 LICENSE 选择）。
2. `strokes`（字体派生物）与 `medians`（参考辅助下生成）的合并发布方式：单一许可还是分文件许可。
3. makemeahanzi tool 代码采用的署名与许可原文补齐。
