# makemeasongti

宋体（文津 WenJin）笔顺数据生产系统：以 hanzi-chai 部件树与笔顺对应为结构来源，在文津原生轮廓上拆笔生成中线，人工修桥／修复模板批量迁移，产出覆盖《通用规范汉字表》全部 8,105 字的 makemeahanzi 兼容数据。

产物为 `{ char, strokes, medians }` 三字段（1024 坐标，y 向上，基线 900），发布于 `build/gsc_tier_{1,2,3}.txt`。来源、许可与第三方材料台账见 [PROVENANCE.md](PROVENANCE.md)。

## 当前状态

- 自动生成与审查管线已全量试运行：8,105 字候选、几何检查（1024 栅格合成差异）、自动验收落盘；异常进入修复队列并记录原因。
- 首批人工验收样本（一～十、国、建、凡、三、个、珌 等）已落盘；机器通过不等于人工验收，抽样播放核对仍在进行。
- 覆盖率与缺口见 `build/coverage.json`；全量质量闭环见 [ROADMAP.md](ROADMAP.md) Phase 3。

## 快速开始

依赖：Node.js 22+、Python 3.9（fontTools）、本地 Playwright Chromium（批量驱动）；前端构建需 pnpm。

```bash
# 0. 构建前端（源码在 app/web，产物入 dist，已随仓库提交时可跳过）
cd app/web && pnpm install && pnpm build && cd ../..

# 1. 准备字库目录与文津轮廓缓存（vendor/ 见 PROVENANCE）
python3.9 scripts/production/prepare.py
python3.9 scripts/production/prewarm.py     # 预提取全部轮廓（约 7 秒）

# 2. 启动统一服务（React 前端 + 全部 API，单端口）
node app/server.mjs                        # http://localhost:4410
#    页内三个标签：自动生成与审查（含内嵌修桥）／描字（iPad 同端口）／逐笔轮廓修复

# 3. 无头批量驱动（生成→浏览器几何检查→安全补齐→自动验收）
python3 scripts/production/drive.py --gsc

# 4. 组装与终验
node scripts/production/status.mjs          # data/auto-status.json 队列快照
node scripts/build/assemble.mjs             # build/ + coverage.json
node scripts/build/validate.mjs             # build/validation.json
```

旧实现（原 4400／4402／4405 三服务）保留在 `app/lib/` 供参考：核心算法模块仍由统一服务导入，旧入口不再启动。

## 质量规则

- 自动检查完全通过即落盘 `automatic_pass`；仅有"笔画对应不确定"提示时仍须人工完整播放确认（`reviewed_pass`）。两者分开记录，人工记录不被自动验收覆盖。
- 已验收结果按最终内容冻结；算法或来源变化使未验收候选过期，重新生成后才可审查。
- 几何检查：1024 栅格合成缺失／溢出各 ≤2 像素、无空笔画／碎片、中线采样点位于对应笔画内（试运行参数，校准见 `scripts/tolerance-calibration/`）。
- 笔数与五类笔顺码以 TSV／hanzi-chai 展开为准（两者 8,105 字全量一致，并经 GF 0023-2020 原件抽样核对）；不采用 makemeahanzi medians 的笔数。

## 目录速览

| 路径 | 内容 |
|---|---|
| `app/server.mjs` | 统一服务：React 前端 + 生产／修桥／人工修复／描字全部 API（:4410）；列表查询走状态索引（毫秒级） |
| `app/web/` | Vite+React+TS 前端：审查（含内嵌修桥）／描字／逐笔轮廓修复 |
| `app/lib/` | 旧三服务快照（仅供参考；核心算法模块仍被统一服务导入） |
| `scripts/production/` | 目录准备、轮廓预提取、无头批量驱动、状态聚合与抽检 |
| `scripts/*-validation/` | 各阶段验证脚本与报告（字库、迁移、Phase 2、笔数差异、原件核对） |
| `data/reviewed/` | 已验收三字段（产品数据） |
| `data/auto/`、`data/reviews/`、`data/bridges/`、`data/manual/` | 中间态（可重建，auto 不入库，快照见 `data/auto-status.json`） |
| `build/` | 发布组装产物与覆盖／终验报告 |

详细结构见 [STRUCTURE.md](STRUCTURE.md)，需求与流程见 [PRD.md](PRD.md)，进度见 [ROADMAP.md](ROADMAP.md)。

## 许可

最终许可待定案（见 [NOTICE.md](NOTICE.md) 与 PROVENANCE）；发布包不含任何 vendor 原始输入。
