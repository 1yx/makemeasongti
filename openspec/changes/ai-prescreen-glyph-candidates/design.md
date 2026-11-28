# Design

## Context

动机见 proposal.md「Why」。与实现相关的现状：

- 看图的是 agent 自己（多模态），不是外部服务；每字一张图、一张表，上下文成本按批控制。
- `render.mjs` 已把候选渲染成 1024px SVG（原始轮廓浅灰、区域按笔号着色、桥红色、中线带起止与笔号），`candidateSvg()` 与 `svgToPng()` 可复用；`crop.mjs` 只裁像素。
- `lib.mjs` 的 `colors` 是 16 色循环，第 17 笔起撞色（麟 23 笔、鳞 20 笔）。
- 人工记录 `data/reviews/<hex>.json` 由 `/api/review` 独占写入，`decision` 只允许 `reviewed_pass|needs_review|skipped`；`accepted()`（candidates.mjs）与 `canApprove`（review-policy.mjs）只看这些字段与 `glyph_sha256`。
- 状态索引 `data/auto-status.json`（schema 2）是派生视图：`rowFor()` 在 `app/server/status-index.mjs`，`scripts/production/status.mjs` 可从原始文件重建；写路径同步维护对应行。
- 本轮修字沉淀的字表工具在 `/tmp/gsc/`（`status.mjs` 回读、`review.mjs` 标记表、`uncovered.mjs` 未覆盖像素、`missing.mjs` 无主像素），尚未入库。

## Goals / Non-Goals

- 目标：把「渲染 → 自动取放大窗 → 一张审图页 → 逐笔结论 → 记录 → 汇总表」做成可重复、可续跑、可回查的 skill；记录与人工字段严格隔离；`pass` 的可信度用校准度量而不是假设。
- 非目标：不做页面徽标／排序；不替代人工验收；不在本 change 内对 `pending` 全量跑；不追求把 `read.mjs` 的规则判据搬进视觉提示词（两者是互补的读者）。

## Decisions

### D1. agent 驱动、脚本分段（prepare / write），不做单一脚本

脚本负责确定性的部分（回读与重建、渲染、取窗、拼页、打印表、写记录、刷索引），agent 负责 `read` 审图页并给出逐笔 JSON。
备选「一个脚本跑完」需要外部视觉 API，与现状（无 key、模型即 agent）不符；备选「全部由 agent 手工操作」不可重复、无法续跑。

### D2. 记录放 `data/reviews/<hex>.json` 的新字段 `ai_prescreen`，而不是新文件或新 `decision` 值

- 新 `decision` 值会被 `/api/review` 的白名单拒绝，且会进入 `accepted()`／`reviewable` 过滤的判定路径，等于改人工验收语义。
- 单独文件（如 `data/ai-reviews/`）多一处事实源，重建、归档、迁移都要另管。
- 同文件新字段：`/api/review` 写入时用 `{...existingReview, ...}` 合并，会保留未知字段（`confirmed_` 的写法已如此），无需改服务端写入路径；读取侧只需 `rowFor()` 多读一个字段。

记录结构：`{verdict, per_stroke:[{stroke, name, verdict, issue}], model, at, revision, glyph_sha256}`；`revision`/`glyph_sha256` 与人工记录同义，候选一重建即不匹配。

### D3. 审图页＝同一 SVG 的多视图网格，不裁像素

用 `candidateSvg()` 生成一次 SVG，放进一个 HTML 页面：左侧全字 1024，右侧 4–6 个固定尺寸的窗，每个窗用 CSS `transform: scale(k) translate(-x,-y)` 显示同一 SVG 的局部并叠加标题「笔 a × 笔 b @(x,y)」；`svgToPng` 截整页。比 `crop.mjs` 裁像素少一次渲染、不丢矢量精度，窗数与缩放可配置。
备选：分别渲染各窗再拼图（多 N 次渲染，且需要自己合成）。

### D4. 放大窗按桥端点聚簇自动取，而非按部件包围盒

这一批看错过的位置全在交叉／接点（磨 的横竖交叉带、鳞 的米交叉、锅 的口部）。取法：把候选桥的两端点按 60px 距离聚簇，每簇包围盒外扩 40px，按簇内桥数与面积排序取前 N；至少覆盖：交叉矩形（4 端点）、T 口（2 端点）、三桥顶点。部件包围盒作为兜底（无桥的部件出一个窗）。

### D5. 校准门是数据，不是开关

校准字集＝人工记录 `decision==='needs_review'` 的全部字（当前 156，重建后跑）。度量＝「AI 判 pass ∧ 人工退回过」／「人工退回过且 AI 已审」。上限初值 20%（可配置），结果与字集、revision 列表写进本 change 的 `results.md`；超限时汇总表把 pass 行标「未展示（校准未达标）」。上限值不写进规格，由 results 记录并随批次调整。

### D6. 调色板与编号

`candidateSvg()` 增加可选的宽调色板（≥24 色区分度优先）与区域编号叠加（区域质心处标 `r7`），审图页默认启用；`render.mjs` 的默认输出不变，避免影响现有读图习惯与文档里的颜色描述。

### D7. `/tmp/gsc` 工具入库

`status.mjs`→`charlist-status.mjs`、`review.mjs`→`charlist-flags.mjs`、`uncovered.mjs`→`uncovered.mjs`、`missing.mjs`→`missing-ink.mjs`，统一走 `lib.mjs` 的 `parseArgs`/`read`/`candidates`，输入统一为「字串或 @文件」（与 D1 的 skill 参数一致）。

## Risks / Trade-offs

- [agent 看图在整图上会漏细节（锅 鳞 都在放大后才发现）] → D3/D4 的多窗审图页；表格里同时给 `read.mjs` 的强判据作为对照；skill 规定 wrong 必须能在放大窗里指出位置。
- [AI 判 pass 的字被当成已验收] → D2 隔离 + 规格「不改人工验收字段」+ 校准门；`accepted()` 不变，页面与脚本都没有把 `ai_prescreen.verdict` 当验收的路径。
- [上下文成本] → 幂等跳过 + 按批（skill 默认每批 ≤20 字，`--prepare` 可指定 `--limit`）。
- [候选在准备与写入之间被重建] → `--write` 校验 `revision`/`glyph_sha256` 与当前一致，不一致则拒写该字并标「候选已变化，请重审」。
- [`/api/review` 写入是否会丢掉 `ai_prescreen`] → 实现时用现有合并写法验证；任务里含回归用例（写入人工记录后 `ai_prescreen` 仍在）。
- [调色板改动影响现有渲染脚本输出] → 作为 `candidateSvg` 的可选项，默认行为不变；现有测试不受影响。

## Migration Plan

1. 入库 `/tmp/gsc` 工具与 `ai-screen.mjs`（纯新增，不改现有脚本行为）。
2. `rowFor()` 增加 `ai` 字段与 `scripts/production/status.mjs` 重建支持；旧索引文件缺该字段时视为无记录。
3. 校准批次：在 156 个人工退回字上跑，写 `results.md`；根据结果决定 `pass` 是否展示。
4. 回滚：删除 `ai_prescreen` 字段与 `rows[字].ai` 即可，人工记录与冻结产物从未被触碰。

## Open Questions

- 校准上限的最终数值（初值 20%，等 results 出数后由用户定）。
- 每批字数上限的默认值（建议 20，视实际上下文占用调整）。
