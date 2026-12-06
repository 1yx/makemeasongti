# Tasks

## 1. 清单与量测（不改算法）

- [ ] 1.1 新脚本 `scripts/candidate-inspection/junction-inventory.mjs 字… [--backlog] [--accepted]`：参考中线按包围盒缩放后列相接的两笔与类型（L 角／落笔／竖挂撇／折角／交叉），每个接头放探测点核对落盘候选的状态（已分开／并在一起／被拆开／只切一缘），输出逐处表与按机制汇总；只读，不写候选、草稿、验收记录。验证：对 胰 腋 腐 腺 腾 膜 膨 的输出与 design.md Context 表逐项一致。
- [ ] 1.2 量测：对一级未验收字跑 `--backlog`、对已验收字跑 `--accepted`，统计每种接头的命中字数与已验收字里「并在一起／被拆开／只切一缘」的误报底数，写入 results.md；据此定 D3 的参考覆盖阈值与 D7 是否可做（已验收误报高则先修检出器）。
- [ ] 1.3 模板失败原因：给 `applyComponentBridge` 加阶段与原因记录（`matchComponent` 各返回点、`catch` 的异常信息）写进候选 `log`，`XG_DEBUG` 同步打印，产物不变；对 7 字与一级积压里有右槽模板的 90 字跑 `replay-template.mjs`，按原因分类计数写入 results.md，定 D2 的改法。验证：`pnpm test` 全绿，膜 的 `log` 里有「馍→莫@1 匹配失败」与阶段。

## 2. 模板路径

- [ ] 2.1 按 1.3 的主因修改配对（逐桥配对、按部件自身外框缩放或走 `matchSideRegions`）：配上的采用、配不上的保留原生切刀，整体过笔数／提取／约定守卫／栅格门禁后采用并记下两类桥，采用率不足整体退回并记录；`TEMPLATE_PARTIAL=off` 关闭。验证：`replay-template.mjs 膜 --template 馍:1:1`、`膨 --template 彭:null:1` 非 null 且约定干净；`component_bridge_transfer` 字数、`pnpm run test:templates`、`node scripts/production/check-transfer-targets.mjs --production` 不退；回归用例覆盖「只差少数配不上」「大面积配不上」「部分采用违反约定退回」。
- [ ] 2.2 `automaticComponentsFor` 的目标与来源结构放宽到两操作数（⿱ ⿸ ⿺ ⿿），槽位按操作数位置；取不到范围时退到槽位对应模板并记录。验证：腐 列出 俯→府@0 并尝试匹配；抽 20 个 ⿰ 字的模板清单与从前逐项相同（回归断言）。
- [ ] 2.3 龹 类派生部件的子槽模板：只做可行性记录（卷／拳 等已确认的字、龹 在骨架里的原子路径、`skeleton` 能否给出子槽），在 results.md 写明做不做与理由，不实现。

## 3. 生成侧守卫

- [ ] 3.1 接头构造切刀（D3）：`generate.mjs` 默认路径出结果后按 1.1 的清单找「并在一起」的接头，逐处（每字至多 3 处）构造切刀重切并照常对应，采用条件沿用 `acceptsRepair`，另加两笔名形相符、参考覆盖各 ≥ 九成、逐笔违例分下降；记 `junction_cut_repair`（接头、两笔、构造的点），`JUNCTION_CUT_REPAIR=off` 关闭。验证：夹具 胰 第 7 笔只是横、第 8 笔从横左端起竖；腾 第 6 笔只含撇、第 7 笔横两段连续；`XG_DEBUG` 打印每处的候选与采用与否；已验收对照 俯 卷 不变。
- [ ] 3.2 亻 先分开再复核（D7）：`shoulderInstances` 命中而两笔同区时先按 3.1 构造切刀（接缝规则取共边，取不到时从竖顶两角向撇下缘投影），再走接缝复核；分开后仍 ambiguous／insufficient 的按现状记录。验证：腋 第 7、8 笔与 腐 第 4、5 笔为撇、竖，后续各笔名字归位；`shoulder_checks` 不再是 not_applicable／insufficient（或如实记 ambiguous）；府 自身的 `ok` 不变。
- [ ] 3.3 折角切刀（D4）：折角处单条切刀分开横段与折后段、两块参考覆盖 ≥ 九成且删后笔数不变时删掉重切；三桥仍归 `singleStrokeTriangles`；`FOLD_CUT_REMOVAL=off`。验证：腋 第 10 笔横撇两段完整、腐 肉的横折钩完整、膨 口的横折两段完整；夹具 虽 螺（口模板从竖右侧竖切起）与 乳（三桥三角）不变。
- [ ] 3.4 单侧交叉补齐（D5）：先用 `stages.mjs 腺 膜 胰 --bridges --semantic` 定位是哪一步删了另一缘，指向单一步骤的判据错误就改那一步，否则在 `generate.mjs` 做守卫——横（含底横）穿斜笔只切一缘、外段并进斜笔时补另一缘与连接桥，采用同 `restoreCrossingRectangles` 口径；`CROSSING_COMPLETION=off`。验证：膜 第 12 笔横左右连续、胰 第 8 笔含底横左段、腺 第 9 笔只是白底横；交叉正例 拷 咖 伪 往 低 抛 逐笔不变。
- [ ] 3.5 嵌套口日的角部构造（D6）：前件的外框按部件自身笔画（参考覆盖到部件树该节点）取，原生端点对连桥后仍违反约定的也进入构造。验证：膨 口的左竖到顶、顶横回到横折；膜 日左上角的竖与横折分开；角部构造既有回归（口 日 左上／左下）不变；腺 修好底横后复测左下角度量并记录是否仍命中。
- [ ] 3.6 对应复测：切分修好后用 `read.mjs` 与 1.1 复测 腾 第 5、9 笔是否仍互换、膜 各笔名字是否归位；仍互换则记入 results.md 并交 `repair-stroke-slot-correspondence`，本提案不加名形罚分。

## 4. 回归与文档

- [ ] 4.1 全套回归：`pnpm test`、`node scripts/production/check-review-gates.mjs` 无误拦漏检、`node scripts/production/check-generated.mjs` 已验收字与冻结产物一致；167 字回放与全部草稿字关／开对照（各守卫独立开关），统计修好、弄坏、不变的字数写入 results.md。
- [ ] 4.2 7 字验收：`junction-inventory.mjs` 无「并在一起／被拆开／只切一缘」，`read.mjs` ✓，约定与肩部检查无命中，`reasons` 为空，`geometry.mjs` 缺失／溢出 ≤3、越界 0；按页面同流程 `regen.mjs X --force` 重建后回读 revision 与状态，交用户按 y（人工退回记录受保护，不自动落盘）。未达标的字逐字写明原因。
- [ ] 4.3 文档：`.agents/skills/fix-glyph-candidate/SKILL.md` 现象速查加「两笔相接处没有端点对（L 角／落笔／竖挂撇）」「折角单刀拆开折笔」「交叉只切一缘」三行与实例（胰 腾／腋 腐／膨／膜 胰 腺）；README 质量规则按需补一句模板失败原因的查法；radical-group-review 的月部记录补结论。验证：命令与开关名与代码一致。

## results

（实施时填写：清单量测、模板拒绝原因表、关／开回放、回归结果。）
