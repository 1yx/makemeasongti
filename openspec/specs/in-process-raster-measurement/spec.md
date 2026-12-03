# in-process-raster-measurement Specification

## Purpose

几何指标只能由浏览器量，服务端无法自行判断修复是否成立。 本能力规定服务端进程内栅格测量的行为与一致性条件，使升级链与局部重切能在进程内闭环，并与页面保持同口径。

## Requirements

### Requirement: 服务端进程内栅格测量

系统 MUST 在 Node 内对候选量出与页面 `measure` 同口径的指标，并对冻结对照集达到指标一致。

#### Scenario: 与页面一致

- **WHEN** 对冻结对照集里的字分别用浏览器栅格器与进程内实现测量
- **THEN** missing／overflow 差 ≤3 px，碎片／空笔／中线越界判定相同，逐笔 area／components_4 相同；残余差异按位置分类记档。

#### Scenario: 升级链闭环

- **WHEN** 页面或批处理请求生成且无浏览器可用
- **THEN** 服务端自测并按同次测量决定默认→深度→尾部校验的升级，候选记 `measurement_source`。

#### Scenario: 回退

- **WHEN** 进程内测量与浏览器复测的差超过阈值或判定不同
- **THEN** 以浏览器为准、记下差异，进程内结果只用于升级决策、不用于验收。
