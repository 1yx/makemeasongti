# 重复重建在两份候选间往返

## Why

生成模式取决于旧候选的 deep_recovery、reasons 与几何，历史实测为 A→B→A。 问题记录与复现依据见 [SCRIPT-ISSUES.md](../../../SCRIPT-ISSUES.md#L503)，代表样本为炘、郓、馉。

## What Changes

- 在生产入口用稳定输入驱动有界的默认、深度语义与尾部校验阶段。需要升级时只读取本次生成及同次栅格测量；显式 retry、人工退回与草稿作为独立输入。缓存仅复用匹配的完整结果。
- 以炘、郓、馉为复现入口，增加可重复的验收场景。完成条件为：固定字体、模板、草稿、审查决定、算法与请求，从空缓存、旧默认或旧深度缓存连续三次得到相同产物指纹；显式 retry 在本模式内也收敛。

## Capabilities

### New Capabilities

- `glyph-regeneration` — 重复重建在两份候选间往返的生产行为和回归条件。

### Modified Capabilities

无。

## Impact

主要入口为 `app/server/index.mjs`。缓存键漏掉人工决定或模板会误复用；测试分别改变这些输入，并保留已验收字的 force 保护。
