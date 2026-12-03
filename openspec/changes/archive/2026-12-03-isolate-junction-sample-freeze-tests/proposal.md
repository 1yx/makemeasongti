# 隔离接点样本冻结测试

## Why

测试读取实时人工库并重写提交的 samples.json，首次运行可能失败，同时改变下一次运行的输入。 问题记录与复现依据见 [SCRIPT-ISSUES.md](../../../SCRIPT-ISSUES.md#L333)，代表样本为新增人工确认字后首次运行样本冻结测试。

## What Changes

- 为 freeze-samples.mjs 注入输入根与输出目录；确定性测试读取固定的最小人工输入快照，在两个独立临时目录冻结并比较字节、成员与清单交集。显式维护命令继续支持从实时人工库刷新基线。
- 以新增人工确认字后首次运行样本冻结测试为复现入口，增加可重复的验收场景。完成条件为：隔离测试连续运行两次结果一致，模拟新增人工记录后结果仍相同，仓库 samples.json 与 report.json 的字节不变。

## Capabilities

### New Capabilities

- `junction-sample-freezing` — 隔离接点样本冻结测试的生产行为和回归条件。

### Modified Capabilities

无。

## Impact

主要入口为 `app/test/stroke-junction-validation.test.mjs`。仅改输出目录仍会读到并发变化的人工库，必须一并固定输入并保留真实分类断言。
