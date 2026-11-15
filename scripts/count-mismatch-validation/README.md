# 2.5：18 个笔数差异字逐字核对

2026-11-16。对 `scripts/data-validation/count-mismatches.txt` 中 makemeahanzi medians 笔数与本地 TSV 不符的 18 字逐字核对。

## 结论

- 18 字的 TSV 笔数与 hanzi-chai 展开笔数**全部一致**（两套独立来源；全量一致性已在 [chai-repertoire-validation](../chai-repertoire-validation/README.md) 核对）。
- 差异全部来自 **makemeahanzi medians 相对规范笔数**：17 字多 1 笔（蒐多 2 笔），1 字（亹）少 1 笔。
- 多笔字普遍存在明显短笔画（如 魆 第 10 笔路径长 70、嚄 第 10 笔 94），与"一笔被上游拆成两段"的模式一致；脩 的两短横（110／128）与 亹 的合并属于另一种情况。具体哪一笔与规范冲突需对照原件图形确认。
- **本项目不采用 makemeahanzi 笔数**：生产主流程以 TSV／字库展开为目标笔数；这 18 字的参考中线在笔数不符时不参与桥搜索（`reference.medians.length !== count` 时跳过），无污染风险。
- 是否为上游转录错误，以 GF 0023-2020 原件为准；本报告提供逐字证据，不替代原件校勘（Phase 4.1 处理原件后可复核）。

## 复现

```bash
python3.9 scripts/count-mismatch-validation/audit.py
```

输出 [report.json](report.json)：每字含 TSV 笔数／五类码、字库展开特征序列、makemeahanzi 笔数、差值分类（split／merged）、共线连续检测与最短两笔证据。
