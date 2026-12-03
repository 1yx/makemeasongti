# 交叉处笔画归属错切

## Why

横画在竖缘被截断，竖画吞入横臂；整字叠合仍可能完整。 问题记录与复现依据见 [SCRIPT-ISSUES.md](../../../SCRIPT-ISSUES.md#L273)，代表样本为瑃、诿。

## What Changes

- 在 crossing-rectangle.mjs 按横带上下缘与竖缘寻找交点，在缺原生角点时用实际轮廓相交位置构造端点。枚举局部侧切与连接桥组合，逐次重提区域，以横竖两侧连续性、规范笔数及邻笔轮廓筛选。
- 以瑃、诿为复现入口，增加可重复的验收场景。完成条件为：横的左右臂和竖的上下段逐笔连续，交叉检查通过；缺臂负例仍被拦截，完整「十」保持通过。

## Capabilities

### New Capabilities

- `glyph-crossing-ownership` — 交叉处笔画归属错切的生产行为和回归条件。

### Modified Capabilities

无。

## Impact

主要入口为 `app/test/crossing-rectangle.test.mjs`。只看整字并集会掩盖归属互换，须冻结交点两侧的逐笔截面对照。
