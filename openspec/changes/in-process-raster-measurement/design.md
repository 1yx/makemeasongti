# 服务端进程内栅格测量

## Context

`geometry.js` 用 `document.createElement('canvas')` 栅格化并读 `getImageData` 量指标；Node 里没有 canvas。栅格填充规则（nonzero／even-odd）、抗锯齿边、alpha 阈值决定逐像素结果，纯 JS 实现必须逐像素对齐才能共用同一套 ≤3 px 的门禁。

## Goals / Non-Goals

目标：Node 内产出与页面同口径的指标，供服务端升级决策与局部重切的接受条件；标定到指标一致。非目标：替代页面的可视化；改变门禁阈值。

## Decisions

1. **像素中心采样、与 canvas 同填充规则与阈值。** 先读清 `rasterize`／`measure` 的实际规则（填充规则、alpha 判定、逐笔区域合成方式），按同样规则实现 scanline 填充；连通分量用两遍并查集（4 邻），噪声岛口径与 `measure` 一致（面积 ≥20 px 才计）。
2. **冻结对照集优先于实现。** 用 Playwright 跑一次浏览器栅格器，把样本字的 1024 位图（packed bitset）与指标冻结进 `app/test/fixtures/raster-samples/`；标定测试逐字比位图差异（按位置分类：边、角、细笔画）与指标差异，差异来源与修正记档。
3. **浏览器仍是权威。** 服务端自测结果记 `measurement_source: 'node'`；与浏览器复测的差超过 3 px 或判定不同时，以浏览器为准并记差异，节点实现回退为「只用于升级决策、不用于验收」。

## Risks / Trade-offs

抗锯齿边像素与采样规则的系统性差异可能让 missing／overflow 在细笔画处差几十像素——靠冻结对照集暴露，必要时对边像素按覆盖率 ≥0.5 取样以贴近 canvas 阈值。性能：1024² 位图每字约 1 MB，scanline＋并查集目标 <50 ms／字，按路径哈希缓存。

## Migration Plan

先冻结对照集，再实现与标定，指标一致后接入 `/api/measure`，最后让 drive／prepare 在无浏览器时走节点测量。回退只需关掉服务端自测分支，页面路径不变。
