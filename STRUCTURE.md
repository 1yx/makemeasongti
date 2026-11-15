# 项目目录结构

标注“计划”的文件或目录尚未创建。

```text
makemeasongti/
├── PRD.md                         # 产品需求
├── ROADMAP.md                     # 实施计划
├── PROVENANCE.md                  # 第三方材料来源与许可
├── GLYPHS.md                      # 字形数据清单
├── STRUCTURE.md                   # 项目目录结构
├── KEYWORDS.md                    # 关键词术语表
├── vendor/                        # 第三方原始输入
│   ├── gsc/                       # GSC 分层字表
│   ├── makemeahanzi-medians/      # makemeahanzi 已有中心线（按字 JSON）
│   ├── tsv/                       # 汉字笔顺表（通用规范汉字 8,105 字）
│   └── wenjin/ttf/                # 文津字体 TTF 文件
├── scripts/                       # 校验与导出脚本
│   ├── data-validation/           # 输入数据检查
│   ├── font-validation/           # 字体选型与覆盖检查
│   └── missing-medians/           # 缺失中心线字集导出
├── data/                          # 计划：生产中间态
│   ├── auto/{字}.json             # 自动候选：strokes、medians 与溯源
│   ├── manual/{字}.json           # 人工草稿及完成态
│   └── auto-report.json           # 逐字质检状态
├── build/                         # 计划：审查通过的最终数据
│   └── gsc_tier_{1,2,3}.txt       # 仅含 char、strokes、medians
├── schema.ts                      # 计划：产物类型定义
├── README.md                      # 计划：项目说明
├── LICENSE                        # 计划：最终许可待定
├── NOTICE.md                      # 计划：来源署名
└── CHANGELOG.md                   # 计划：版本记录
```
