# 修复笔画真实碎片

## Why

碎片告警可能来自针尖噪声、同一笔断裂或邻笔被误并。 问题记录与复现依据见 [SCRIPT-ISSUES.md](../../../SCRIPT-ISSUES.md#L266)，代表样本为墡、湫。

## What Changes

- 先按在途栅格变更的分量面积口径重新分型；对持续阻断的实质分量，沿两分量最近的原始轮廓回查切桥，恢复本笔连续边或将误并分量归回邻笔，再提取整字。
- 以墡、湫为复现入口，增加可重复的验收场景。完成条件为：真碎片阻断归零，真实断开的负例仍被拦截，细尖噪声按既有面积口径处理；缺失与溢出各 ≤3 像素。

## Capabilities

### New Capabilities

- `glyph-fragment-recovery` — 修复笔画真实碎片的生产行为和回归条件。

### Modified Capabilities

无。

## Impact

主要入口为 `scripts/technical-validation/geometry.js`。直接连接最近分量可能跨越字内留白，只有原轮廓支持的重连才能采用。
