# 修复仍越界的笔画中线

## Why

已有像素覆盖收点后仍可能越界，需确定采样点偏移或上游笔区误配。 问题记录与复现依据见 [SCRIPT-ISSUES.md](../../../SCRIPT-ISSUES.md#L265)，代表样本为佽。

## What Changes

- 沿用 coverage-based-median-pull-and-fragment-threshold 的覆盖口径，记录越界点与本笔轮廓的距离。边缘采样偏移沿局部笔势收至覆盖充足处；连续远离的点先复核笔区及对应，再在正确区域内重建该段中线。
- 以佽为复现入口，增加可重复的验收场景。完成条件为：生产栅格测得越界点为零，起笔、转折、收笔与方向符合逐笔标注；故意跨到邻笔的中线仍触发检查。

## Capabilities

### New Capabilities

- `glyph-median-recovery` — 修复仍越界的笔画中线的生产行为和回归条件。

### Modified Capabilities

无。

## Impact

主要入口为 `scripts/technical-validation/geometry.js`。盲目将点吸到最近边缘会截短笔锋；对照修前修后折点、覆盖长度及同形已验收字。
