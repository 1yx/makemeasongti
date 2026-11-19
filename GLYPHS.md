# GLYPHS — 字形与笔顺数据清单

> 本页记录本仓库字集数量与位置

## 数据位置与口径

| 说明 | 字数 | 位置 |
|---|---:|---|
| GSC 字表 | 8,105 | [gsc_tier](vendor/gsc/)|
| 已有 medians | 6,834 | [makemeahanzi-medians/](vendor/makemeahanzi-medians/) |
| 缺失 medians | 1,271 | [missing.txt](scripts/missing-medians/missing.txt) |
| GSC 非 BMP 字符 | 196 | [non-bmp.txt](scripts/font-validation/non-bmp.txt) |
| 存量 medians 数量与 TSV 笔画数不符 | 18 | [count-mismatches.txt](scripts/data-validation/count-mismatches.txt)，逐字核对见 [count-mismatch-validation](scripts/count-mismatch-validation/README.md) |
| TSV 笔顺核对表 | 8,105 | [汉字笔顺表_通用规范汉字8105.tsv](vendor/tsv/汉字笔顺表_通用规范汉字8105.tsv) |



## 字形结构分布（全部 8,993 个 model）

`operator` 只出现在 `compound` 与 `spliced_component` 字形上，共 12 种、8,439 字；其余四类字形没有 `operator`。

| 类别 | 数量 | 含义 |
|---|---:|---|
| ⿰ | 5,520 | 左右 |
| ⿱ | 2,107 | 上下（含 130 个 `spliced_component`） |
| ⿸ | 311 | 左上包围 |
| ⿺ | 186 | 左下包围 |
| ⿵ | 83 | 上三包围 |
| ⿹ | 66 | 右上包围 |
| ⿲ | 45 | 左中右 |
| ⿳ | 45 | 上中下 |
| ⿴ | 39 | 全包围 |
| ⿷ | 17 | 下三包围 |
| ⿶ | 12 | 左三包围 |
| ⿻ | 8 | 重叠 |
| `derived_component` | 359 | 派生部件（无 operator） |
| `basic_component` | 187 | 基础部件（无 operator） |
| `spliced_component` | 130 | 拼接部件（均有 operator ⿱，已计入上表） |
| `identity` | 8 | 恒等引用（无 operator） |
