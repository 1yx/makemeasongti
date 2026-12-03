# 包围部件的角部切分

## Why

厂、广、尸、疒、户的顶横常与撇连成一面；生成器有时拆开另一笔来凑足笔数。逻的罒左上角还缺一个端点。

## What Changes

- 从咸、疗开始，在相邻凹角间试切；通过横臂、撇身与角块探测点检查归属，再确认相邻折笔仍连续。
- 逻单列缺端点路径。仅在轮廓投影能定位对应边缘时构造局部端点，重切失败回退。用压、厢、庄、座检验已有正确角部。

## Capabilities

### New Capabilities



### Modified Capabilities

- `glyph-junction-segmentation`：补充「包围部件的角部切分」的验收要求。

## Impact

endpointsFor、桥候选搜索、默认生成入口。覆盖 默认生成咸、疗以及同类有端点字 及其回归对照。
