# Proposal

## Why

站点（chinese-typing-practice.com）部首页的字表成员，现在由站点自己的字频字典库 `hanzi_db.csv` 的部首号决定。那是 Unihan 已弃用的 `kRSKangXi` 字段（Unicode 15.1 起移出 Unihan），没有撇号，所以 素、系 排在纟页、金、鉴 排在钅页；它又是前 9,900 字的字频表，GSC 有 1,133 个字不在其中（已验收的里有 136 个），无论验收得多好都上不了任何一页。本仓库导给站点的清单只带结构（部件字形与逐笔归属 `parts`），不带归部，两边没有统一的部首分类。

用户已定：归部统一用 Unihan 18.0 `kRSUnicode` 的「号＋撇号」，键放在清单里；一个号有几种写法的（忄／心、火／灬、扌／手）与 hanzi-chai 结构搭配拆成多个形式，同级放在清单；带撇号的键以 `-0` 作后缀，多形式的从 `-1` 起递增。

## What Changes

- 清单 `build/site-manifest.json` 的 schema 保持 1，只加字段（原定升到 2，2026-12-11 用户改为不升：新字段对旧读法透明，站点按 `form` 判成员的变更不靠版本号；见 design D7 的修订）。
- `characters[char]` 新增 `radical`（部首键：`"85"`、`"120-0"`）与 `form`（写法条目：`"61-1"`；该字的部首写法在结构里定位不到时为 `null`）。`tier`、`parts` 不变。
- `components[]` 从写死的 27 个部件改为「有已验收字的全部部首写法条目」，每条新增 `radical` 与 `form`，其余字段（`id`、`source`、`stroke_numbers`、`stroke_features`、`strokes`、`medians`、`normalization`）不变。
- 归部：入库切片 `scripts/candidate-inspection/inputs/unihan-18.0.0-kRSUnicode.txt` 的第一个值。号不带撇号 → 键就是号；带撇号 → 键是「号-0」。
- 写法：同一键内，按 hanzi-chai 的部件写法（氵、忄、⻊、灬……，含 `tier1-radical-forms.mjs` 的位置变体表）拆分，位置不拆（月在左与在下是同一条「月」）。只有一种写法的键，条目 id 就是键；多种写法的键，条目 id 为「号-1」「号-2」……按已验收字数降序编号。
- 站点部首页的成员判定改读 `characters[char].form === components[i].form`（`form` 为 `null` 的字不出现在写法页上）。这部分在站点仓库的变更 `radical-membership-by-manifest` 里做；本变更只负责清单。
- 不变：`parts` 仍按顶层操作数归属，供高亮；`release` 指纹；`--check`。

## Capabilities

### New Capabilities

- `site-manifest`: 导出给 chinese-typing-practice.com 的清单——每个已验收字的部首键（Unihan 18.0 kRSUnicode）与写法条目（hanzi-chai 结构）、逐笔部件归属，以及每个写法条目的部首字形。

### Modified Capabilities

（无。清单导出此前没有规格，站点一侧的规格变化在站点仓库的变更里。）

## Impact

- 代码：`scripts/build/export-site-manifest.mjs`（`Ownership` 不变；新增归部与写法拆分，`DEFAULT_COMPONENTS` 退役）；`app/test/site-manifest.test.mjs`（加部首键与形式的断言）；写法拆分与 `scripts/candidate-inspection/tier1-radical-forms.mjs` 的定位规则同源，抽成可共用的模块。
- 下游：chinese-typing-practice.com 的 `src/lib/radicals/manifest.ts`、`build-data.ts`、`scripts/build-radicals.ts`、`data/radicals/radicals.json`。上线顺序：站点先同时接受 schema 1 与 2（只有 2 才按 `form` 判成员），本仓库再切到 2。
- 与 `gsc_db.csv`（另一位 agent 在做）的关系：成员判定不再依赖它；它只提供排序、拼音、释义。清单里的键可以回对它的部首列，作为两个仓库的一致性检查。
- 规模（按 2026-12-11 的 3,785 个已验收字）：206 个号 → 210 个键（21 个号带撇号）→ 224 个写法条目（18 个号不止一种写法；其中 金、糸、言、食 的两种写法由撇号本身分开）。部首写法在结构里定位不到的字 433 个：415 个属于只有一种写法的键，一律归该条目（整字 142 个不高亮，273 个的变体部件认出后高亮）；18 个属于多种写法的键，`form` 为 `null`、不上写法页。归部都仍在 `radical` 里。
- 文档：README、STRUCTURE、RADICALS.md 里「站点清单」与「部首的两个来源」两处随之更新。
