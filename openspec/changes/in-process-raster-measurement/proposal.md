# 服务端进程内栅格测量

## Why

几何指标（缺失／溢出像素、碎片、空笔、中线越界）只能由浏览器 canvas（`scripts/technical-validation/geometry.js`）量，服务端自己判断不了「修好了没」：升级链（默认→深度→尾部校验）全靠页面／drive 多跑一轮，局部重切（笔数、交叉、接缝、碎片、合成差异、中线越界）的接受条件也都依赖像素指标，没有它只能改完等人量。

## What Changes

- 新增纯 JS 栅格器与 `measure` 同口径实现（像素中心采样、与 canvas 一致的填充规则与阈值），在 Node 里对候选量出 missing／overflow／fragmented／empty／逐笔 area／components_4／small_components／median_points_outside。
- 用浏览器栅格器对样本字（88 字快照＋炘 郓 馉 诿 僎 等）冻结 1024 位图与指标作对照，逐字标定到指标一致（missing／overflow 差 ≤3 px、碎片／空笔／越界判定相同），残余差异记档。
- 接入：服务端可在进程内 `/api/measure`（或 `/api/check` 的服务端自测分支）出指标，候选记 `measurement_source`；drive／prepare 的「生成→量→修→再量」不再依赖 Playwright。浏览器仍是权威：差异超阈值时保留浏览器复测。

## Capabilities

### New Capabilities

- `in-process-raster-measurement` — 服务端进程内栅格测量的生产行为、与页面的一致性条件与回退。

### Modified Capabilities

无。

## Impact

主要入口为新模块 `scripts/technical-validation/raster-node.mjs` 与 `app/server/index.mjs`。不在算法哈希清单内（测量口径不变，不改切分）。标定集用位图（packed bitset）冻结，体积约 1–2 MB。
