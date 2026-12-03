# 自动抹平固化旧桥

## Why

批量抹平写入桥草稿，后续重建优先重放旧桥，阻断饥→饣的新来源。 问题记录与复现依据见 [SCRIPT-ISSUES.md](../../../SCRIPT-ISSUES.md#L252)，代表样本为饶、馅、𫗴。

## What Changes

- 让 smooth-boundary.mjs 与审查页自动修补共用服务端的自动修正语义。补丁绑定基准候选与来源指纹，基准变化时失效重算。显式人工修桥仍写草稿；旧草稿仅在能证实纯自动来源且无后续人工编辑时转为派生产物。
- 以饶、馅、𫗴为复现入口，增加可重复的验收场景。完成条件为：两入口自动抹平后均可采用合格的新饣来源，人工草稿的桥、笔序和中线覆盖可原样回读；来源不明的旧草稿保留。

## Capabilities

### New Capabilities

- `automatic-boundary-repair` — 自动抹平固化旧桥的生产行为和回归条件。

### Modified Capabilities

无。

## Impact

主要入口为 `scripts/production/smooth-boundary.mjs`。只按 repair.method 判定可能抹掉混合编辑，旧数据缺证据时保守保留并列出待核清单。
