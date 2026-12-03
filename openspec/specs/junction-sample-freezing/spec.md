# junction-sample-freezing Specification

## Purpose

测试读取实时人工库并重写提交的 samples.json，首次运行可能失败，同时改变下一次运行的输入。 本能力规定隔离接点样本冻结测试的可观察行为，使修字者能用固定输入复现代表样本，并逐项核验处理结果与已有对照。

## Requirements

### Requirement: 隔离接点样本冻结测试

系统 MUST 满足以下验收条件。隔离测试连续运行两次结果一致，模拟新增人工记录后结果仍相同，仓库 samples.json 与 report.json 的字节不变。

#### Scenario: 代表样本复现

- **WHEN** 在隔离数据上按生产流程重放新增人工确认字后首次运行样本冻结测试的故障输入
- **THEN** 隔离测试连续运行两次结果一致，模拟新增人工记录后结果仍相同，仓库 samples.json 与 report.json 的字节不变。

#### Scenario: 测试失败或并发运行均不污染仓库

- **WHEN** 实时人工库新增记录或两次测试并发执行
- **THEN** 各测试得到相同冻结结果且仓库基线字节不变。
