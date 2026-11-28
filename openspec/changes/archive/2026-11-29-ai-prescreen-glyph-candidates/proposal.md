# Proposal

## Why

人工退回过的 156 字和从未审过的 4600 余字都靠人逐字播放确认；规则读字（`read.mjs`）对已验收字误报很低，却看不见「桥在哪」这类切法问题（胸 蜀 索 鳞 都曾读成 ✓ 又被退回）。多模态模型已经能在这一批修字里直接看渲染图和放大裁剪（磨 鳞 锅），把这一步做成可重复、可回查的 **AI 预审**，用来给人排看字顺序、给修字脚本定位错笔，而不是替代人的 y／n。

## What Changes

- 新增项目 skill `ai-review-glyph-candidates`：参数接受 **charList 字串**（如 `那鳞`）或 **charList 文件**（`@文件`；连写一行与一行一字两种格式都收），去空白、去重、按目录校验。
- 新增脚本 `scripts/candidate-inspection/ai-screen.mjs`，两个入口：
  - `--prepare`：逐字回读 `/api/character`（stale 则按页面流程重建，记下 revision），跳过「已有 `ai_prescreen` 且 revision 相同」的字（幂等、可续跑、按批），复用 `render.mjs` 出全字分色图，按桥端点聚簇自动取交叉／接点放大窗，拼成一张审图页（`/tmp/ai-screen/<hex>.png`），并打印每字的笔号／笔名／中线起止／`read.mjs` 标记表。
  - `--write`：把 agent 看图后的逐笔结论写进 `data/reviews/<hex>.json` 的新字段 `ai_prescreen`，刷新状态索引 `rows[字].ai`，输出汇总表（字｜机器状态｜AI 判定｜错笔）。
- `ai_prescreen` 记录：`{verdict: pass|fail|unsure, per_stroke:[{stroke, name, verdict, issue}], model, at, revision, glyph_sha256}`；候选重建后记录自动视为过期；**不改 `decision`／`confirmed`**，`accepted()`、`canApprove`、自动落盘、冻结产物一律不受影响。
- **校准门**：`pass` 在页面上被标为「可优先按 y」之前，必须先在人工退回过的字集上跑一遍并记录「AI 判 pass 且人工退回过」的比例；高于约定上限时汇总表只展示 `fail`，`pass` 不展示。比例与字集写进 change 的 `results.md`。
- 把本轮修字沉淀在 `/tmp/gsc/` 的字表工具（状态回读、每笔标记、未覆盖像素、无主像素）收进 `scripts/candidate-inspection/`。
- 审图页调色板不再 16 色循环（麟 鳞 20–23 笔撞色），区域叠加编号。
- 不在本 change 内：页面列表的徽标／排序（`web/src` 另行处理）、对 `pending` 全量的批跑、让 `pass` 在任何情况下替代人工验收。

## Capabilities

### New Capabilities

- `glyph-ai-prescreen`：按字表对候选字做 AI 视觉预审——批次成员可回查、记录绑定候选修订且不改人工字段、结论带笔号与现象、校准门决定 `pass` 能否展示。

### Modified Capabilities

无。人工验收（`reviewed_pass`／`needs_review`／`skipped`）与冻结基线的需求不变；`radical-group-review` 讲的是人工批次的结果可回查，本 change 的记录字段与之并列、不重叠。

## Impact

- 数据：`data/reviews/<hex>.json` 多一个可选字段 `ai_prescreen`；`data/auto-status.json`（schema 2）的 `rows[字]` 多一个可选字段 `ai`，`scripts/production/status.mjs` 重建时一并带上。
- 代码：新增 `scripts/candidate-inspection/ai-screen.mjs`（渲染侧复用 `render.mjs`／`crop.mjs` 的 SVG＋playwright 管线）、`app/server/status-index.mjs` 的 `rowFor` 读一处字段；不改 `/api/review`、不改 `review-policy.mjs`。
- 文档：`.agents/skills/ai-review-glyph-candidates/SKILL.md`、`fix-glyph-candidate/SKILL.md` 加一条「AI 预审只写 `ai_prescreen`，不改 `decision`」。
- 成本：agent 每字 1 次 `read`（一张审图页）加一张文本表；按批 10–20 字运行。
