# 折笔跨过转角保持连续

## Context

玻的横钩与横撇串段，懈、象、警的折笔只剩横或竖钩。角部缺刀也能产生同一表象。 复现入口见 SCRIPT-ISSUES.md 的 B20261203 批次。

## Goals / Non-Goals

横钩、横撇或横折钩保有完整两段，邻近撇的起笔与区域独立。转角前后归同一笔，中线依序过角，模板迁移保留邻笔归属。人工草稿用于生成后的逐笔对照；规则依据几何和笔形，避免字码特判。

## Decisions

1. 先重放角部修复后的痪、遍、屑、疗；对剩余错例记录坡／豫等来源模板在范围、端点配对与重切校验中的拒绝原因。
2. 比较原生与模板切法：在转角两侧及钩端取样，验证同一槽位的区域连续、中线按书写方向经过转角，邻笔不被吞入。无可靠模板时用相同条件筛选局部桥编辑。

## Risks / Trade-offs

验玻懈象警，复跑皮、象、勹、⺈字族及 pnpm run test:templates 和 check-transfer-targets.mjs --production。 逐笔核对探测点归属、笔序和有向中线，要求目标错笔消失、read.mjs 回读通过、1024 浏览器测量缺失和溢出各 ≤3。

## Verification

以 SCRIPT-ISSUES.md 的 34 字为共同回放字表，在隔离 DATA_DIR 记录本提案涉及的错笔、同部件对照与其余字的变化。默认生成移除目标字草稿、缓存候选及同字模板。咸、摊、屑的最新草稿仍待人工确认，仅以已确认的局部关系作断言。

## 诊断记录（2026-12-03，进行中）

**重放。** 隔离服务默认路径回放 玻 懈 象 警（修前产物存 data/tmp/gen-base，data/tmp 不入库）：玻 横钩／横撇串段、懈 横折钩只剩竖钩、象 口 的横折只剩顶横、警 口 的竖中线 10 单位——与 SCRIPT-ISSUES 折笔条一致；今日的角部补刀（enclosure-corner-cuts）与折笔名罚分（foldPenalty）对这四字产物无影响。

**模板为何不采用（玻，坡→皮@1）。** `replay-template.mjs 玻 --template 坡:1:1` 得 null。临时在 `left-ren-template.mjs` 的 `matchComponent` 加 XG_DEBUG 日志：`transferContour(input, 1)` 返回 null（玻 有 3 个轮廓、16 桥、12 区，皮 的范围取不成单一轮廓），于是 `applyToScope(…, ordinary=null)` 直接返回 null；`fallingTurns` 分支因 `direct` 为空走 `recoveredCuts`，三次 detached 试切（`applyToScope` 带 contour=true）也都在端点配对／重切校验里返回 null（具体哪一步要再加日志）。`generate` 里 玻 只采用了 玖→王@0（王 的范围是独立轮廓），皮 的四条模板连尝试都没进 `rejected_components`。下一步：给 `transferContour` 的「多轮廓范围」路径（皮 的横钩／撇 与 竖／横撇 两块不相连）加合并范围，或走 `matchSideRegions` 时先把 detached 试切的拒绝原因（端点距离 > scale·0.1、弦角、角点键）记进 `rejected_components`，再决定放宽哪一条。
