# 草稿区域与方向往返一致

## Why

遣的候选按槽位保存方向；draft.mjs 以其为基准时直接把方向交给按区域读取的 bridgeState。屑的区域索引也曾在仅改笔序或中线时互换。

## What Changes

- 分别在候选和草稿入口标明方向索引语义，通过 order 的置换逐区转换；已保存的区域标志直接使用。
- 在固定桥集下按轮廓核对区域身份，保持提取与排序分离；桥集改变时重新建立映射，遇到歧义提示重新选择区域。

## Capabilities

### New Capabilities



### Modified Capabilities

- `glyph-regeneration`：补充「草稿区域与方向往返一致」的验收要求。

## Impact

scripts/candidate-inspection/draft.mjs、bridgeState 和草稿读写。覆盖 遣从无草稿候选预览并保存后重建 及其回归对照。
