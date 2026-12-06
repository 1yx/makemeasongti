# Proposal

## Why

月（肉）部 76 字人工过目后退回 7 字——胰 腋 腐 腺 腾 膜 膨，退回原因全在右半部件的接头切分（夷 的横与竖折折钩、夜／府 的单人旁、泉 的白底横、龹 的撇脚、莫 的日与大、壴 的口），不在月本身。7 个候选都只带 `uncertain_stroke_correspondence`／`stroke_playback_review`（腐 另有 `shoulder_insufficient`，腺 膜 有约定命中），门禁看得见却修不了。逐字读下来是三类原生切分管不到的接头：两笔相接处没有凹角端点对、并成一块（6/7）；折角处的切刀把同一折笔拆成两段（3/7）；交叉处只切了一缘、横的外段并进斜笔（3/7）。另有 2 字有已确认的同位置来源（馍→莫、彭→彭）却没走模板路径——`applyComponentBridge` 返回 null 且不留原因；全部候选里记录了右槽（或整字）模板的 1,692 个只有 8 个走了模板路径，一级未验收里这样的字有 90 个。这些接头不靠人修桥就过不了，而同类接头在积压里成批出现。

## What Changes

- 接头清单工具：新脚本 `scripts/candidate-inspection/junction-inventory.mjs 字… [--backlog] [--accepted]`，按参考中线找出相接的两笔（L 角、笔端落在另一笔上、竖挂在撇上、折角、交叉），用探测点核对落盘候选在该处是「已分开／并在一起／被拆开／只切一缘」并按机制汇总；对一级积压与已验收字各跑一遍，得到每种接头的命中字数与已验收误报底数。
- 模板路径：`applyComponentBridge` 返回 null 时把失败阶段与原因写进候选 `log`（槽位轮廓取不到范围、切刀配对不上的条数与位置、重切校验、异常信息）；按量出的主因修——切刀逐条配对、配上的采用、配不上的保留原生切刀并整体校验；`automaticComponentsFor` 的目标与来源结构放宽到两操作数（⿸ 腐 ← 俯@1 的府）；龹 类派生部件的子槽模板只做可行性调查。
- 接头构造切刀（生成侧守卫）：结果里两笔并成一块而参考里它们是相接的两笔时，在该接头按几何构造切点（L 角取内角凹点与外框上的外角点；落笔处取笔端两侧的凹角，没有凹角时构造；竖挂撇按单人旁接缝取共边），切开重切并照常对应；只在笔数正确、无提取错误、栅格门禁通过、两笔名形相符且参考覆盖各 ≥ 九成、不新增阻断时采用，记 `junction_cut_repair`，`JUNCTION_CUT_REPAIR=off` 关闭。嵌套 口／日 的角部构造前件改按部件自身笔画取外框，已有原生端点对但连桥后仍违反约定的也进入构造。
- 折角切刀：折笔折角处把横段与折后段分开的单条切刀，两块合起来正是参考里的一笔折笔且删后笔数不变时删掉（三桥三角仍由 `singleStrokeTriangles` 处理）。
- 单侧交叉补齐：横（含底横）穿过斜笔只保留一缘切刀、外段并进斜笔时补另一缘切刀与连接桥，横外段回到横；与 `restoreCrossingRectangles` 同口径采用。
- 回归：7 字默认路径 `reasons` 为空、`read.mjs` ✓、约定与肩部检查无命中，用户所指的那一笔与相邻笔各自连续；167 字回放、全部草稿字关／开对照、已验收字 `check-generated` 不变。

## Capabilities

### New Capabilities

- `component-template-transfer`: 部件模板的可用与采用——匹配失败必留原因、切刀按桥配对可部分采用、槽位与来源覆盖两操作数结构，使有同位置已确认来源的字走模板路径而不是静默退回默认路径。

### Modified Capabilities

- `glyph-junction-segmentation`: 新增三条要求——两笔相接处并成一块时构造切刀分开；折角处拆开同一折笔的单条切刀不保留；交叉处只切一缘时补齐另一缘。
- `corner-endpoint-construction`: 角部构造的外框与留白前件改按部件自身笔画取，邻笔并进来不再放弃构造；该角已有原生端点对但连桥后仍违反约定的也进入构造。
- `glyph-shoulder-recovery`: 撇与竖并成一块、没有共边可取时，先构造切刀分开再复核接缝，而不是记「两笔无共边」了事。

## Impact

- 代码：`app/lib/bridges/generate.mjs`（接头构造、折角切刀、单侧交叉三道守卫，做法同 `convention_repair`，都进算法哈希）、`app/lib/bridges/left-ren-template.mjs`（失败原因入 log、逐桥配对）、`app/server/candidates.mjs`（`automaticComponentsFor` 结构放宽）、`app/lib/bridges/corner-construction.mjs`（前件）、`ren-shoulder-apply.mjs`（先分开再复核）；新脚本 `scripts/candidate-inspection/junction-inventory.mjs`；测试夹具 胰 腋 腐 腺 腾 膜 膨，以及「不能弄坏」的对照（已验收的口日折角与交叉正例 虽 螺 拷 咖 伪 往 低 抛，与 府 俯 卷 的单人旁、龹）。
- 数据：算法哈希变化使未验收候选过期（现有过期＋待复核数）；已验收 3,975 字不受影响；与其它待做的算法改动合批后再重建二三级。7 字带人工退回记录，修好后仍需用户按一次 y，不会自动落盘。
- 文档：fix-glyph-candidate 技能的现象速查加「两笔相接处没有端点对」「折角单刀拆开折笔」「交叉只切一缘」三类与实例；radical-group-review 的月部记录补结论。
