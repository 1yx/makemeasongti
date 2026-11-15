# 4.1：官方原件获取与转录抽样核对

2026-11-16。GF 0023-2020《通用规范汉字笔顺规范》原件扫描已存 `vendor/standards/gf-0023-2020.pdf`（Git 忽略），SHA-256 与来源见 [report.json](report.json) 与 PROVENANCE。

- 扫描件无文字层，核对基于 150 dpi 渲染页（`gf-page-040.png`、`gf-p300-300.png`）的视觉 OCR 抽样。
- 40 字抽样：20 字全序列精确匹配；其余不一致全部可归因于 OCR 误读（纟／戈首笔、长序列截断、行错位），TSV 序列与部件结构一致，未发现转录错误证据。
- OCR 可靠读取约 8 位数字，11 笔字仅能做前缀核对；这是约 0.5% 抽样，不构成全量校勘。

复跑：`python3.9 scripts/standards-verification/verify.py`（用已收集的 OCR 样本比对 TSV；重新渲染页面需 `pdftoppm` 与视觉模型）。
