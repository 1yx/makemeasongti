# 整字合成缺失或溢出

## Why

1024 栅格的缺失或溢出超限，成段漏墨与少量边缘残差需要不同修法。 问题记录与复现依据见 [SCRIPT-ISSUES.md](../../../SCRIPT-ISSUES.md#L263)，代表样本为槠、朕。

## What Changes

- 按差异掩膜的连通域对照原轮廓和笔区。成段缺失回溯切口与闭面，重提所属笔；仅对已证实归属的细边残差使用现有边界修复，再经生产栅格复测。
- 以槠、朕为复现入口，增加可重复的验收场景。完成条件为：缺失与溢出各 ≤3 像素，受影响段归属符合逐笔标注，相邻笔无新增碎片或越界。

## Capabilities

### New Capabilities

- `glyph-composite-recovery` — 整字合成缺失或溢出的生产行为和回归条件。

### Modified Capabilities

无。

## Impact

主要入口为 `scripts/technical-validation/geometry.js`。单靠像素补齐可能把墨面补给邻笔，须逐笔播放并对照修前修后的所属区域。
