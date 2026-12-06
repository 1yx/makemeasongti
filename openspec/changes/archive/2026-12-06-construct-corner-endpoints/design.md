# Design

## Context

上次实验 0/74 的两处失误：内角点从原生端点表里找（43 字的洞角不是带 corner 标记的端点），外角点用理想坐标而不是 `splitPathAtPoint` 返回的真正切分点当桥端点（重切时上游断言抛错）。页面「新增端点」的流程是：`splitPathAtPoint` 取切分点 → 写进草稿 `extra_endpoints` → 生成前 `applyExtraEndpoints` 把主路径与最近的轮廓各切一次 → 人把新端点连桥。

## Goals / Non-Goals

**Goals:** 口、日左上／左下角的构造切点；构造→重切→校验闭环；只用现成函数，不碰提取器。

**Non-Goals:** 其他接点（折角、交叉块、部件间接触）的构造；读不出的硬字（先要补齐切分）。

## Decisions

- **D1 内角点取洞轮廓的顶点。** 部件的洞是该部件外框内缩的闭合轮廓；左上角取洞包围盒左上角最近的顶点（日有两个洞，左上取上洞、左下取下洞）。顶点一定在路径上，不必再切。
- **D2 外角点用真正的切分点。** 外角目标＝内角点正上方（下方）、外轮廓在该 x 附近的最高（低）边；`splitPathAtPoint(input.path, 目标)` 返回切分点与距离，距离 >6 说明那里没有直边，放弃。
- **D3 走草稿路径重切。** `applyExtraEndpoints(input, [切分点])` 后以 `{hash, bridges:[...当前桥, [内角, 切分点]], preserve_bridges:[]}` 作草稿调 generate，对应、方向照常。
- **D4 校验才采用。** 笔数＝规范笔数；无 stroke_count_mismatch／extraction_error／median_failed／crossing_misassigned；该处命中消失且高置信命中数减少；不带新阻断；栅格几何（进程内 measure，1024）：缺失、溢出各 ≤3，无空笔、碎片、中线越界。
- **D5 顺序。** 原生端点对的补刀先试（更可靠），失败再构造；同一角只构造一次。

## Risks / Trade-offs

- [切分点落在曲线上把曲线拆成两段] → splitPathAtPoint 对 Q 一分为二，格式与页面新增端点相同。
- [构造的桥与既有桥交叉或产生零长桥] → 上游断言会抛错，按校验不过处理；内角与切分点相距 <18 时直接放弃。
- [构造点使区域变多] → 笔数校验挡住。

## Migration Plan

实现与回归后提交；对 78＋24 字回放记录；算法哈希变化，一级字表随后重建。
