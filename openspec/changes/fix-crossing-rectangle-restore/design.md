# Design

## Context

实验件 `experiment/hook-bar-crossing.experiment.mjs`（verify-horizontal-turn-hook-bridge-repair）在沥 上把 2 桥截断版修成与人工通过的 助 相同的 4 桥矩形，几何 0/2、揭示单调；限制是只扫描 feature 为横折钩的笔画。𬣡 的缺陷（斜钩携带两横的左臂）与线／栈／贱同型，只是横的主人 feature 为「横」。

## Goals / Non-Goals

让生成器在任何「横被穿过」的交叉处不再输出截断的横；不处理模板迁移对轮廓变体的失配（另立 change），不改桥搜索的代价函数。

## Decisions

1. 触发条件只用几何：两条原生竖桥跨越同一横带（近竖、长度 14–64、上下端高度差 ≤0.45×间距、相距 20–160）；保留的一条两端在横主人区域的轮廓上，缺失的一条两端落在另一笔区域上；该区域越过缺失竖桥沿横延伸（横带中心线上外侧 12 单位处有墨且不属于横主人），且在横带上下都有墨（穿过）。横主人 feature 以「横」开头。
2. 修复：加入缺失竖桥与两条弦，重提取；要求笔数不变、其余区域逐字相同、横外段回到横主人、横主人原中线两端仍在、穿过笔画的头尾（原中线两端）仍在且不再携带横外段、两区域都含带中心。方向用 defaultReversed 以原方向为提示重算。
3. 在同一调用内循环直到没有新的可修交叉（上限 8 处），避免 𬣡 这种两处交叉只修一处。
4. 位置：generate.mjs restore 序列（restoreBranchContact、restoreHookContact 之后），受 `!draft && !gridSeed && !derived && n===count` 与 transferredSlots 锁约束，与现有 restore 一致。

## Risks / Trade-offs

- 误触发：只在重提取后所有核验通过时才改，否则保留原切分；用人工确认字（施、的 与 27 个已确认版本）作反例回归。
- 不覆盖：派生模板标记 derived 的结果（伪 在生产配置下仍会被沿用）、桥搜索无法给出两条竖桥的字（驰）；这些留给后续。
