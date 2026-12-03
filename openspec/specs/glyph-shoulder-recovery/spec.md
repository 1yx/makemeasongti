# glyph-shoulder-recovery Specification

## Purpose

肩部识别在部分槽位缺少轮廓证据，撇与竖的切分仍被阻断。 本能力规定恢复有轮廓证据的撇竖接缝的可观察行为，使修字者能用固定输入复现代表样本，并逐项核验处理结果与已有对照。

## Requirements

### Requirement: 恢复有轮廓证据的撇竖接缝

系统 MUST 满足以下验收条件。可确认样本恢复正确撇竖并通过检查，证据不足的对照保留 shoulder_insufficient，指出槽位、笔号及缺失的边。

#### Scenario: 代表样本复现

- **WHEN** 在隔离数据上按生产流程重放僎、儆、鸺的故障输入
- **THEN** 可确认样本恢复正确撇竖并通过检查，证据不足的对照保留 shoulder_insufficient，指出槽位、笔号及缺失的边。

#### Scenario: 仅单侧切线可见

- **WHEN** 目标槽位仅有单侧轮廓可作支持
- **THEN** 系统返回证据不足与定位信息，保留人工复核入口。
