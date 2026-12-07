# 复合字中交叉四臂的逐笔归属

## Why

某、栗的木底横左段并进撇；煮的长撇上段进入横；禽的框顶横分进左竖和撇折。笔数正确仍可串笔。

## What Changes

- 记录某、煮、禽每个交点是否被提议、是否触发第二遍、四臂验收结果及最终槽位，据此决定修改发现、触发或采纳步骤。
- 沿两笔各自主轴放置四臂探测点，重排后按笔号验中心双主人、各臂单主人；同时检查框的折段与相邻交点。拒绝破坏既有正确交点的替换。

## Capabilities

### New Capabilities



### Modified Capabilities

- `glyph-crossing-ownership`：补充「复合字中交叉四臂的逐笔归属」的验收要求。

## Impact

generate.mjs、crossing-bands.mjs、交叉恢复与采纳判定。覆盖 默认生成某和煮 及其回归对照。
