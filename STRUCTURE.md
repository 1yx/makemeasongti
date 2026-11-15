# 项目目录结构

标注“计划”的文件或目录尚未创建。`vendor/` 被 Git 忽略；原始材料和下载快照不随代码提交。

```text
makemeasongti/
├── PRD.md                         # 产品需求与当前生产流程
├── ROADMAP.md                     # 实施计划与已验证进展
├── PROVENANCE.md                  # 第三方材料来源与许可
├── GLYPHS.md                      # 字形数据清单
├── STRUCTURE.md                   # 项目目录结构
├── KEYWORDS.md                    # 关键词术语表
├── app/
│   ├── production-server.mjs      # 自动生成与审查服务，localhost:4405
│   ├── review-policy.mjs          # 前后端共用验收门槛，区分对应提示与硬性错误
│   ├── production-core.mjs        # 骨架粗定位、桥迁移与原生中线对应
│   ├── production.html / production.js # 部件队列、生成、检查、播放与审查
│   ├── repertoire.py             # 共用字库标签、引用及笔顺展开
│   ├── production.test.mjs        # 字库、生成及 31 字迁移回归
│   ├── production-api.test.mjs    # 隔离数据下的生成、审查与修桥交接检查
│   ├── BRIDGES.md                 # 修桥工具用法与首个验收样本
│   ├── bridge-server.mjs          # 主修桥服务，localhost:4402（含 /manual.html 人工修复入口）
│   ├── bridge-core.mjs            # 拆笔、端点校验和区域合并
│   ├── bridge-editor.html         # 三栏布局与样式
│   ├── bridge-editor.js           # 修桥、选区、拖动笔顺、方向与播放
│   ├── bridge-core.test.mjs       # 核心回归检查
│   ├── bridge-order.check.js      # Playwright 拖动笔顺检查
│   ├── manual.html / manual-editor.js # 逐笔轮廓修改与人工中线补充页
│   ├── manual-core.mjs / manual-core.test.mjs # 人工记录校验与测试
│   └── server.py / index.html / app.js  # 描线原型，localhost:4400
├── vendor/                        # 第三方原始输入与源码
│   ├── gsc/                       # GSC 分层字表
│   ├── makemeahanzi-medians/       # 已有中心线（按字 JSON）
│   ├── makemeahanzi-tool/          # 上游 tool 分支，矢量拆笔与自动中线
│   ├── wenjin/ttf/                # 文津 P0/P2/P3 字体
│   ├── tsv/                       # 8,105 字笔数与五类笔顺码
│   ├── hanzi-chai/                # 部件、字形、笔顺组合与分类器源码
│   ├── hanzi-chai-repertoire/      # 官网发布字库压缩快照
│   ├── docs/、api/                # hanzi-chai 数据文档与接口源码
│   └── font/                      # Chai Sans / Serif 的 PUA 字形 UFO
├── scripts/
│   ├── data-validation/           # 字表、medians、TSV 检查
│   ├── font-validation/           # 字体选型、cmap 覆盖及异常字集导出
│   ├── missing-medians/           # 缺上游 medians 的字集导出
│   ├── technical-validation/      # 原近邻切分实验、共用 geometry.js
│   ├── alignment-validation/      # 对齐与交叉重叠实验
│   ├── stroke-cap-validation/     # 笔端补全实验
│   ├── cost-validation/           # 历史计时工具，已取消正式成本估算
│   ├── upstream-vector-validation/ # 原生矢量拆笔验证、共用 tool.mjs
│   ├── radical-transfer-validation/ # “珌→必”31 字迁移脚本、报告与播放对照
│   ├── chai-repertoire-validation/ # 实际字库、GSC 展开与笔顺核对脚本和报告
│   ├── phase2-validation/         # Phase 2 固定样本、失败分布、前后对照与只读几何检查
│   ├── whole-bi-validation/       # Phase 1.7 必迁移 31 字整字回归
│   ├── count-mismatch-validation/ # 18 个笔数差异字逐字核对
│   ├── standards-verification/    # GF 0023-2020 原件获取与转录抽样核对
│   ├── tolerance-calibration/     # 全量几何样本容差校准与抽检规则
│   ├── build/                     # 发布组装与终验
│   └── production/                # 目录准备、轮廓预提取、无头批量驱动、状态聚合、抽检与统计
├── data/                          # 中间态、修桥草稿及已审单字
│   ├── bridges/                   # 修桥关系、笔顺与方向草稿
│   ├── reviewed/珌.json           # 首个已验收完整单字（已扩展至全量验收集）
│   ├── components/必.json         # 从已验收“珌”提取的模板与来源哈希
│   ├── catalog.json               # 可重建的字库、部件倒排和来源索引，Git 忽略
│   ├── font-inputs/{码点}.json     # 原生轮廓缓存，Git 忽略
│   ├── auto/{码点}.json            # 候选、几何检查、来源版本与异常；全量后不入库（可重建），快照见 auto-status.json
│   ├── auto-status.json           # 全量队列状态快照（提交）
│   ├── reviews/{码点}.json         # 首次人工审查时创建，绑定候选版本
│   ├── manual/{码点}.json           # 人工轨迹与轮廓修复草稿
│   └── run-log.jsonl              # 批量驱动运行日志，Git 忽略
├── build/                         # 发布数据与报告（从已验收单字组装，可重建）
│   ├── gsc_tier_{1,2,3}.txt        # 每条仅含 char、strokes、medians
│   ├── coverage.json               # 覆盖清单与缺口
│   └── validation.json             # 终验报告
├── schema.ts                      # 产物类型定义
├── README.md                      # 项目说明
├── LICENSE                        # 计划：最终许可待定
├── NOTICE.md                      # 来源署名
└── CHANGELOG.md                   # 版本记录
```

`hanzi-chai/strokes` 不进行完整克隆，规范原件按需获取并记录来源。输入法编码、评测、词库及未采用的研究仓库已从 `vendor/` 清理，评估记录保留在 [PROVENANCE.md](PROVENANCE.md)。
