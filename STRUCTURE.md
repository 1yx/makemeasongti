# 项目目录结构

标注“计划”的文件或目录尚未创建。`vendor/` 被 Git 忽略；原始材料和下载快照不随代码提交。

```text
makemeasongti/
├── PRD.md                         # 产品需求与当前生产流程
├── ROADMAP.md                     # 实施计划与已验证进展
├── PROVENANCE.md                  # 第三方材料来源与许可
├── GLYPHS.md                      # 字形数据清单
├── RADICALS.md                    # 部件与部首的来源（hanzi-chai 拆字字库、Unihan kRSUnicode）
├── STRUCTURE.md                   # 项目目录结构
├── KEYWORDS.md                    # 关键词术语表
├── app/                           # React 统一应用 + 核心算法库（2026-11-16 重构）
│   ├── server/                   # 统一服务（React 前端 + 全部 API，localhost:4410）
│   │   ├── index.mjs             # 路由层（URL 分发 + HTTP 处理）
│   │   ├── context.mjs           # 共享初始化（catalog/hash/font/文件路径）
│   │   ├── candidates.mjs        # 候选生命周期（entry/stored/accepted/checked）
│   │   ├── bridge-store.mjs      # 修桥状态（bridgeState/Read/Write/logEdit）
│   │   ├── status-index.mjs     # 状态索引
│   │   ├── candidate-directions.mjs # 候选区域方向标记的约定（相对重新提取的追踪中线）、同步与修桥区方向核对
│   │   ├── median-lab.mjs        # 中线画板：预览一笔的轮廓参考层，保存人工标准到 data/hand-medians/
│   │   ├── median-refresh.mjs     # 中线按轮廓量的按需刷新（审查页加载时、批量脚本共用；规则指纹、门禁、三份记录同步与备份）
│   │   ├── stroke-trends.mjs      # 笔名走势：读离线索引聚成类、合并与拆开写 merges.json、手画标准标记
│   │   ├── quick-review.mjs      # 审图页快速审查记录
│   │   └── transfer-sample.mjs   # ⿰ 样本登记
│   ├── web/                       # Vite+React+TS 前端（src/ 源码，dist/ 产物）
│   │   └── src/review|trace|manual # 审查（含内嵌修桥）／描字（iPad）／逐笔轮廓修复／快速审查／中线画板（src/median-lab）／笔名走势（src/stroke-trends）
│   ├── test/                      # 集成测试（spawn 服务器 + HTTP 请求）
│   │   └── production-api.test.mjs
│   └── lib/                       # 核心算法库（单元测试跟源码）
│       ├── production-core.mjs    # 入口（从 bridges/ 重导出）
│       ├── bridge-core.mjs        # 拆笔、端点校验和区域合并
│       ├── review-policy.mjs      # 前后端共用验收门槛
│       ├── manual-core.mjs        # 人工记录校验
│       ├── repertoire.mjs        # 共用字库标签、引用及笔顺展开（原 Python 版已迁移）
│       ├── font-extract.mjs      # 文津 TTF 轮廓提取（零依赖 glyf 解析，与 fontTools 字节级兼容）
│       ├── stroke-trends-index.mjs # 笔名走势索引的生成与规则指纹（按笔缓存量测结果，建索引时算签名；脚本 build-stroke-trends 调用）
│       ├── candidate-dir.mjs      # 候选目录的定位：链接式工作区共用主工作区的 data/auto，CANDIDATE_DIR 可指别处
│       ├── stroke-trends.mjs       # 走势签名：把按轮廓量出的新中线写成可读的走势类（OpenSpec stroke-name-trends）；不放进 bridges/，那里的每个文件都进 algorithmHash
│       ├── *.test.mjs             # 单元测试
│       └── bridges/               # 桥模板（每个模板一个文件）
│           ├── shared.mjs         # 共用几何工具
│           ├── skeleton.mjs       # hanzi-chai 骨架展开
│           ├── outline-median.mjs  # 逐笔按轮廓量中线（outline-legs-v1，OpenSpec recompute-medians-from-outline）
│           ├── generate.mjs        # 候选生成：拆笔、对应模板、定稿前替换中线
│           ├── recovery.mjs       # 桥搜索恢复
│           ├── grid-template.mjs      # 井字格模板（干/于/土）
│           ├── enclosure-template.mjs # 围栏模板（口/囚/国）
│           ├── wall-separator-template.mjs # 墙分隔（田/固）
│           ├── verified-bridge-template.mjs # 绑定轮廓哈希的固／团桥位校正
│           ├── final-cleanup.mjs  # 最终精化（斜桥清理）
│           └── generate.mjs       # 主生成流程
├── vendor/                        # 第三方原始输入与源码
│   ├── gsc/                       # GSC 分层字表
│   ├── makemeahanzi-medians/       # 已有中心线（按字 JSON）
│   ├── makemeahanzi-tool/          # 上游 tool 分支，矢量拆笔与自动中线
│   ├── wenjin/ttf/                # 文津 P0/P2/P3 字体
│   ├── tsv/                       # 8,105 字笔数与五类笔顺码
│   ├── hanzi-chai/                # 部件、字形、笔顺组合与分类器源码
│   ├── hanzi-chai-repertoire/      # 官网发布字库压缩快照
│   ├── docs/、api/                # hanzi-chai 数据文档与接口源码
│   ├── standards/                # 已存档的规范原件
│   ├── strokes/                  # 本地规范资料副本
│   └── font/                      # Chai Sans / Serif 的 PUA 字形 UFO
├── scripts/
│   ├── data-validation/           # 字表、medians、TSV 检查
│   ├── font-validation/           # 字体选型、cmap 覆盖及异常字集导出
│   ├── missing-medians/           # 缺上游 medians 的字集导出
│   ├── technical-validation/      # 原近邻切分实验、共用 geometry.js
│   ├── alignment-validation/      # 对齐与交叉重叠实验
│   ├── stroke-cap-validation/     # 笔端补全实验
│   ├── upstream-vector-validation/ # 原生矢量拆笔验证、共用 tool.mjs
│   ├── radical-transfer-validation/ # “珌→必”31 字迁移脚本、报告与播放对照
│   ├── candidate-inspection/      # 审查页同口径的字表工具：按部首号分组（tier1-radicals.mjs）、按写法分组、缩略图表；radical-forms.mjs 是部首写法的定位规则，分组脚本与站点清单导出共用；inputs/ 是 Unihan 18.0.0 的 kRSUnicode 切片
│   ├── chai-repertoire-validation/ # 实际字库、GSC 展开与笔顺核对脚本和报告
│   ├── count-mismatch-validation/ # 18 个笔数差异字逐字核对
│   ├── standards-verification/    # GF 0023-2020 原件获取与转录抽样核对
│   ├── tolerance-calibration/     # 全量几何样本容差校准与抽检规则
│   ├── archive/                # 已归档的历史验证脚本（cost/phase2/whole-bi/template-bridge）
│   ├── build/                     # 发布组装与终验
│   ├── inspect-char.mjs           # 单字生成状态查看（序列/桥/中线/骨架/几何，支持 --compare）
│   └── production/                # 目录准备、无头批量驱动、状态聚合与抽检；已验收产物只换中线（refresh-accepted-medians）；笔名走势索引（build-stroke-trends）
│       └── check-generated.mjs   # 按字重新自动生成，对照最终 JSON
├── data/                          # 中间态、修桥草稿及已审单字
│   ├── bridges/                   # wenjin-{码点}.json 草稿及同名字根的 -log.jsonl 操作日志
│   ├── reviewed/珌.json           # 首个已验收完整单字（同目录逐字保存后续验收产物）
│   ├── components/必.json         # 从已验收“珌”提取的模板与来源哈希
│   ├── catalog.json               # 可重建的字库、部件倒排和来源索引，Git 忽略
│   ├── font-inputs/{码点}.json     # 原生轮廓缓存（入库，字体不变就不变）
│   ├── auto/{码点}.json            # 候选、几何检查、来源版本与异常；可重建，不入库（只有钉住的样例在库里），几个工作区共用主工作区的那一份（app/lib/candidate-dir.mjs）；快照见 auto-status.json
│   ├── auto-status.json           # 全量队列状态快照（提交）
│   ├── reviews/{码点}.json         # 自动或人工验收记录，绑定候选版本与内容
│   ├── manual/{码点}.json         # 逐笔轮廓修复草稿（十六进制码点）
│   ├── manual/{字}.json           # 描字记录
│   ├── hand-medians/{字}.json     # 中线画板保存的人工标准（每字一份、按笔号：stroke/feature/points/saved_at）
│   ├── priors/                    # 已登记逐笔先验的索引（可重建、入库）
│   ├── stroke-trends/             # 笔名走势索引 index.json（可重建、入库）、按笔缓存 cache.jsonl（不入库）；merges.json 合并组（入库）
│   └── run-log.jsonl              # 批量驱动运行日志，Git 忽略
├── build/                         # 发布数据与报告（从已验收单字组装，可重建）
│   ├── gsc_tier_{1,2,3}.txt        # 每条仅含 char、strokes、medians
│   ├── site-manifest.json          # 给 chinese-typing-practice.com 的清单（schema 仍是 1、只加字段：部首键、写法条目、逐笔归属、部首字形）
│   ├── coverage.json               # 覆盖清单与缺口
│   └── validation.json             # 终验报告
├── schema.ts                      # 产物类型定义
├── README.md                      # 项目说明
├── LICENSE                        # 计划：最终许可待定
├── NOTICE.md                      # 来源署名
└── CHANGELOG.md                   # 版本记录
```

`vendor/strokes/` 当前有本地资料副本，规范原件按需核对并记录来源。输入法编码、评测、词库及未采用的研究仓库已从 `vendor/` 清理，评估记录保留在 [PROVENANCE.md](PROVENANCE.md)。
