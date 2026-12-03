# 逐笔报告中线覆盖不足

## Why

尴的第13横只剩衬角，象第6平撇与警第17竖中线分别仅16和10单位。三者在现有判定下只剩播放复核。

## What Changes

- 对齐规范槽位，同时测量轨迹相对区域长边和同尺度参考笔长的比例。区域本身只剩衬角时用后者识别。
- 以区域长边30%、绝对长度40单位作为待标定信号。按笔形区分天然短点与缺段；缺参考时给出证据不足，高置信缺段在复核前禁止自动通过。

## Capabilities

### New Capabilities



### Modified Capabilities

- `automatic-stroke-acceptance`：补充「逐笔报告中线覆盖不足」的验收要求。

## Impact

stroke-geometry.mjs、judgeAcceptance、read.mjs。覆盖 回读尴、象、警的已知错版 及其回归对照。
