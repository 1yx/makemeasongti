# Design

## Context

动机见 proposal.md。与范围有关的现状（代码事实）：

- 目标侧只有两种范围取法，都假设 ⿰：`transferContour(input, slot)` 取最左（slot 0）／最右（slot 1）的轮廓再 `componentScope`；`matchSideRegions` 按区域中心的横坐标排序，取与模板笔数最接近的 n 个区域试 `regionScope`。对 ⿱ 的 森，`transferContour(森, 0)` 取到的是**左下角**的木（box 32..495 × −79..457），顶上的木（32..996 × 408..858）根本取不到。
- 来源侧已有按笔画取范围的做法：`componentBridgeTemplate` 在 `transferContour` 的结果重切对不上槽位时，退到 `regionScope(source, new Set(slots.map(i => source.order[i])))`（含接缝的变体）。`regionScope(source, selected)` 用「被选区域与未选区域共享的切刀」作接缝，按接缝把整字轮廓劈成两侧，给范围带 `input.contours`、`box`、`seams`。
- `applyToScope` 后半段（切刀按包围盒贴附、映射到目标端点、重切、中线代价与歧义校验）与结构无关，可复用；它已经区分接缝（`seamKeys` 保留）与内部切刀（映射替换）。
- 部件迁移后的「其余切分交桥搜索」已有：`generate.mjs` 在 `reused.result.raw.length !== entry.count` 时 `recoverBridge(..., reused.protectedPoints)`，再重放模板核对。
- 骨架原子的路径带嵌套下标（`森[1] > 林[0] > 木`），`slots` 现在只按 `${char}[${slot}]` 取顶层；模板构造 `componentFor(target, source, sourceSlot, targetSlot)` 只收整数槽位。
- 形状数据：森 顶上的木宽高比 2.14（扁），独立木 1.01；森底下的林 2.14，霖／焚／婪 里的林 2.10–2.15；修前 森 默认产物错的是第 9、11、12 笔（右下的木，在林里）。

## Goals / Non-Goals

**Goals:** 任意深度的操作数都能套同名的已确认来源；⿰ 以外的范围取法只有一种且可解释；迁移套错对象时被校验拦住；⿰ 字一字不变；森 絮 腐 默认路径复现人工产物。

**Non-Goals:** 不恢复「取不到范围退到来源中线」的引导线退回（已默认关）；不做 5.2 的逐刀配对；不改 ⿰ 的两种取法与桥搜索的代价函数；不重建二三级。

## Decisions

- **D1 目标侧范围取法＝引导线归属 → 区域 → `regionScope`。** 对操作数各笔（按骨架路径取到）的引导线（整字贴附后的 24 点）数落在每个区域多边形里的点：区域里一半以上的引导点属于该操作数、或含该操作数 ≥6 个引导点（骑在两个操作数之间的未切开区域）即入选；`regionScope({raw, bridges, path, contours}, selected)` 得到带接缝的范围。区域取当前结果（模板循环里的 `result`／`bridges`，同 `matchSideRegions`），不用原生切分（笔数常不对）。被否的备选：按轮廓归属——相接的部件共用轮廓（森 12 笔只有 3 条轮廓），轮廓分不出部件。
- **D2 门槛：⿰ 以外只走 D1。** `matchComponent` 里目标结构非 ⿰ 时跳过 `transferContour` 与 `matchSideRegions`，直接用 D1；取不到范围返回空并记 `scope` 原因（5.1 的 log 机制已有）。⿰ 目标走原路。来源侧同理：来源字非 ⿰ 时不信 `transferContour(source, slot)`，直接走 `componentBridgeTemplate` 已有的 `regionScope(slots)` 兜底。
- **D3 模板按路径构造。** `componentFor(target, source, sourcePath, targetPath)`、`componentBridgeTemplate(source, path, slots)`：路径是下标数组；`slots` 按骨架路径的名字前缀取（`atom.path` 去掉下标后与目标路径的名字序列一致）。整数字符串槽位仍是路径 `[slot]` 的特例。
- **D4 大者优先与来源排序。** 自顶向下遍历目标部件树：节点有已确认来源（自身已确认，或含它的字已确认且该字结构里它在同名位置）就作为套用单位，不再下钻；否则下钻；叶子仍无来源则放弃该处。来源排除目标字自身，按「来源操作数引导框宽高比与目标之差」升序，每个操作数至多试 3 个来源，每字至多 12 次重切（森 的 66 个 辶 来源那种规模不能再出现）。被否的备选：目录倒排顺序取第一个能匹配的——与形状无关，霖 与 森 的林形状相同却可能排在那之后。
- **D5 配准先按操作数自己的包围盒。** `applyToScope` 现有的 `fit(bridge, template.box, scope.box)` 是各向异性缩放，正好适合被压扁的部件（森 顶上的木 2.14 对 1.01）。在样本上量「映射后切刀端点到最近目标端点的距离／范围尺度」：多数切刀在现有容差（scale×0.1）内就不加新配准；否则再加按操作数轮廓角点的相似变换（Procrustes，均匀缩放＋平移），作为有条件的后续任务而不是默认路径。被否的备选：直接上相似变换——旋转对汉字部件没有意义，而各向异性缩放本就对应部件在结构里被压扁的情形。
- **D6 接缝与其余交桥搜索。** 模板只带操作数内部的切刀（`componentBridgeTemplate` 已排除接缝）；多份模板按顺序套，后一份在前一份的桥集与结果上取范围，保护点（`protectedPoints`）累加；整字笔数不符时用累加的保护点跑一次 `recoverBridge`，修不好整体退回默认路径并记录（沿用 ⿰ 部件迁移后的现有流程）。
- **D7 范围一致性校验。** `applyToScope` 重切后，按引导线归属算「含该操作数 ≥6 个引导点的最终区域集合」，要求与「范围内的区域在整字里的编号集合」相等；不等则不采用并记 `scope-mismatch`（森 左下角那次的顶上木引导线会落到范围之外的区域，在这里被拦）。
- **D8 开关与记录。** `TWO_OPERAND_TEMPLATES=off` 关掉整个嵌套来源清单（退回只找整字来源）；`SLOT_GUIDE_FALLBACK` 保持默认关。`XG_DEBUG` 每个操作数打一行：路径、范围里的区域、试过的来源与宽高比差、映射误差、一致性结果；采用时候选记 `component_templates` 的 `path`。

## Risks / Trade-offs

- [骑在两个操作数之间的未切开区域两边都入选，两份模板都去切它] → 先套的赢（后一份在前一份的结果上取范围），一致性校验兜底；桥搜索最后补接缝。
- [骨架引导线只是近似（絮 的 口 的引导线没落进任何轮廓多边形）] → 归属按区域而不是轮廓算，区域由提取器给出，容差放到 ≥6 点／半数；量测任务先在 森 絮 腐 上打印每个区域的归属再定阈值。
- [小部件的配准误差大（森 顶上的木）] → D5 先量；映射不到端点的切刀走 `applyToScope` 现有的拒绝路径；必要时相似变换作有条件任务。
- [尝试次数与耗时] → D4 的上限；来源按宽高比差排序减少无效尝试。
- [与 complete-stroke-junction-cuts 的耦合] → 那边 5.3 的 spec delta 仍写「取不到范围时退到槽位对应模板」，已与默认关的决定不符，须在那边归档前改成「只列出与记录」；本变更的 delta 全用 ADDED，两边任一先归档都能合进主规格。
- [样板数据] → 絮 的人工产物在主仓库未提交；实施前先提交并快进，或临时拷入 worktree 跑测试。

## Migration Plan

1. complete-stroke-junction-cuts 先落门槛（非 ⿰ 不再走 ⿰ 取法）、归档；本变更在其上实施。
2. 范围取法与校验先在 `XG_DEBUG` 下对 森 絮 腐 打印，再接进模板循环；每一步带开关，退回只改环境变量。
3. 全部草稿字与 167 字关／开对照后再合批重建二三级。
