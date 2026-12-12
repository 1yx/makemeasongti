# 关键词

| 关键词 | 含义 |
|---|---|
| cmap（Character Map） | 字体中 Unicode 字符到字形的映射表。覆盖某字表示字体中存在对应字形，不保证字形或笔顺正确。 |
| 文津 P0 | 文津字体分为 P0、P2、P3 等分片，本项目需要的 8,105 个字全部包含在 P0 中 |
| `glyph.operator`（IDS 结构算符） | 记录字的部件组合结构，例如 `⿰` 表示左右结构，`⿱` 表示上下结构。配套字段 `glyph.operandList` 按该结构的顺序列出直接部件。例如「亿」的 `operator` 为 `⿰`，`operandList` 为 `["亻", "乙"]`，分别对应左、右。 |
| `glyph.type`（字形类别） | 字形数据的类别，共五种；只有 `compound` 与 `spliced_component` 带 `glyph.operator`，其余三类没有（数量见 [GLYPHS.md](GLYPHS.md) 字形结构分布表）。 |
| `compound`（组合字） | `glyph.type` 之一，8,309 字。部件组合结构字，均带 `operator`，见 [GLYPHS.md](GLYPHS.md) 字形结构分布表。 |
| `spliced_component`（拼接部件） | `glyph.type` 之一，130 字。拼接生成的部件字形，均带 `operator`（全部为 `⿱`），已计入 operator 统计。 |
| `derived_component`（派生部件） | `glyph.type` 之一，359 字。由其他部件派生的字形，无 `operator`。 |
| `basic_component`（基础部件） | `glyph.type` 之一，187 字。不可再拆的基础部件字形，无 `operator`。 |
| `identity`（恒等引用） | `glyph.type` 之一，8 字。直接引用另一字形的恒等映射，无 `operator`。 |


- data/catalog.json（hanzi-chai 上游模型）：
     - models[ch].glyph.operator：就是 ⿰、⿱、⿺、⿸、⿲、⿳、⿴、⿵、⿶、⿷、⿹、⿻ 这 12 个结构符。
     - models[ch].glyph.operandList：该结构下的部件数组（下标 0、1、2 即槽位）。
     - （在 Unicode 标准里，单个 ⿰/⿱ 叫 IDC，Ideographic Description Character；连同部件写成 ⿰纟工 叫 IDS，Ideographic Description Sequence。）
 - scripts/candidate-inspection/radical-forms.mjs：
     - locate() 返回 pos（把结构符和槽位拼一起，如 ⿰0、⿱1，以及 self、nested、fallback）和 depth（层级：0 本字、1 顶层、2/3 嵌套、-1 定位不到）。
 - build/site-manifest.json：目前没有导出结构/位置字段，characters[ch] 只有 tier、radical、form、parts。
