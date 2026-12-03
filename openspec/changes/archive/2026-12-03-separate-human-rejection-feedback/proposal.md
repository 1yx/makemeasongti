# 退回原因混入旧机器文案

## Why

ReviewPage.tsx 复用 data.reason 初始化输入框，按 n 可将旧机器复判写成人工意见。 问题记录与复现依据见 [SCRIPT-ISSUES.md](../../../SCRIPT-ISSUES.md#L297)，代表样本为汔、代。

## What Changes

- 机器原因和历史意见改为只读展示，每次切字或更换 revision 清空本次意见。保留 n 与退回按钮，用户可写笔号、预期和实见；空输入显式存为「未描述」。回读时区分当前人工意见与历史记录。
- 以汔、代为复现入口，增加可重复的验收场景。完成条件为：空输入退回仅得到「未描述」；输入具体意见时按原文保存到当前候选；切字无串写，旧记录仍可读。

## Capabilities

### New Capabilities

- `glyph-review-feedback` — 退回原因混入旧机器文案的生产行为和回归条件。

### Modified Capabilities

无。

## Impact

主要入口为 `app/web/src/review/ReviewPage.tsx`。避免给快捷退回增加必填步骤；旧记录来源难判时原样展示历史文案，不批量改写。
