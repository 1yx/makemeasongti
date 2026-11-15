# 项目目录结构

标注“计划”的文件或目录尚未创建。

```text
makemeasongti/
├── PRD.md                         # 产品需求
├── ROADMAP.md                     # 实施计划
├── PROVENANCE.md                  # 第三方材料来源与许可
├── GLYPHS.md                      # 字形数据清单
├── STRUCTURE.md                   # 项目目录结构
├── vendor/                        # 第三方原始输入
│   ├── README.md
│   ├── gsc/
│   │   └── gsc_tier_{1,2,3}.txt    # GSC 分层字表
│   ├── makemeahanzi-medians/
│   │   └── {字}.json              # 已有中心线
│   ├── tsv/
│   │   └── 汉字笔顺表_通用规范汉字8105.tsv
│   └── wenjin/ttf/
│       └── WenJinMinchoP{0,2,3}-Regular.ttf
├── scripts/
│   ├── data-validation/
│   │   ├── README.md
│   │   ├── validate_data.py        # 输入数据检查
│   │   └── report.json
│   ├── font-validation/
│   │   ├── SELECTION.md            # 字体选型记录
│   │   ├── validate_wenjin.py      # 字体覆盖检查
│   │   ├── REPORT.md
│   │   └── report.json
│   └── missing-medians/
│       ├── export_missing.py      # 缺失中心线字集导出
│       └── missing.txt            # 1,271 字
├── data/                          # 计划：生产中间态
│   ├── auto/{字}.json             # 自动候选：strokes、medians 与溯源
│   ├── manual/{字}.json           # 人工草稿及完成态
│   └── auto-report.json           # 逐字质检状态
├── build/                         # 计划：审查通过的最终数据
│   └── gsc_tier_{1,2,3}.txt        # 仅含 char、strokes、medians
├── schema.ts                      # 计划：产物类型定义
├── README.md                      # 计划：项目说明
├── LICENSE                        # 计划：最终许可待定
├── NOTICE.md                      # 计划：来源署名
└── CHANGELOG.md                    # 计划：版本记录
```

最终发布包排除 `vendor/` 原始输入；具体发布门槛见 [ROADMAP.md](ROADMAP.md)。
