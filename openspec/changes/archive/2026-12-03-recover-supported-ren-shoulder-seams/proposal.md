# 恢复有轮廓证据的撇竖接缝

## Why

肩部识别在部分槽位缺少轮廓证据，撇与竖的切分仍被阻断。 问题记录与复现依据见 [SCRIPT-ISSUES.md](../../../SCRIPT-ISSUES.md#L268)，代表样本为僎、儆、鸺。

## What Changes

- 复用 ren-shoulder.mjs 的接点与切线检查，在目标槽位枚举实际轮廓上的接点对；将方向、共边和两笔完整性与独立标注比对。将确有接缝和无足够依据的样本分列。
- 以僎、儆、鸺为复现入口，增加可重复的验收场景。完成条件为：可确认样本恢复正确撇竖并通过检查，证据不足的对照保留 shoulder_insufficient，指出槽位、笔号及缺失的边。

## Capabilities

### New Capabilities

- `glyph-shoulder-recovery` — 恢复有轮廓证据的撇竖接缝的生产行为和回归条件。

### Modified Capabilities

无。

## Impact

主要入口为 `scripts/production/check-ren-shoulder.mjs`。模板可能暗含目标答案，盲测排除目标字草稿、候选和目标派生模板。
