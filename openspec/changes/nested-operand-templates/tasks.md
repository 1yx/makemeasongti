# Tasks

## 1. 准备与量测（不改算法）

- [ ] 1.1 样板数据就位：絮 的人工产物（草稿 `wenjin-7d6a`、`reviewed/絮`、`reviews/7d6e`，主仓库未提交）提交并快进到 worktree（或临时拷入）；`node scripts/candidate-inspection/draft-diff.mjs 森 絮 腐` 记录修前的错笔、桥集差异到 results.md。验证：三个字的人工产物与默认路径对照都能读出来。
- [ ] 1.2 量测：按「大者优先」算出 森／絮／腐／膨 会套哪些操作数、各操作数的来源与宽高比差（预期 森→木＋林、絮→女＋口＋糸、腐→府＋肉、膨→彭@1），写 results.md；对每个样板量 ⿰ 原取法给出的范围与人工产物里该部件的真实范围（轮廓数、凹角端点数、原生桥数），膨 预期 3 对 8 轮廓、9 对 25 凹角、0 对 7 桥；全目录 ⿱⿸⿺⿿ 目标里操作数有来源的字数与来源数分布一并写入，定每个操作数试几个来源、每字最多几次重切。验证：表里有每个样板的操作数、来源排序与宽高比差。
- [ ] 1.3 引导线归属表：`XG_DEBUG` 下打印 森 絮 腐 当前结果里每个区域含哪些笔的引导点，定 D1 的两个阈值（含该操作数 ≥6 点／半数以上）；写 results.md。验证：顶上的木、底下的林、女／口／糸、府／肉各自的区域能从表里直接读出来。

## 2. 范围取法与门槛

- [ ] 2.1 新模块 `app/lib/bridges/operand-scope.mjs`：`operandScopeByGuide({input, bridges, result, guide, strokes})` 按引导线归属选区域 → `regionScope` → 带接缝的范围（取不到返回 null 与原因）；`XG_DEBUG` 打印入选区域与接缝。验证：森 顶上的木的范围 ≈ 32..996 × 408..858、底下的林 ≈ 32..996 × −79..371，不再是左下角。
- [ ] 2.2 门槛与完整性：`matchComponent` 对非 ⿰ 目标跳过 `transferContour`／`matchSideRegions`，只走 2.1；⿰ 目标先走原取法，范围不完整（凹角端点不到模板所需的一半、或模板有切刀而范围里既无原生切刀也无可配端点）时改走 2.1 并记 `scope-incomplete`；来源字非 ⿰ 时不信 `transferContour(source, slot)`，直接走 `componentBridgeTemplate` 已有的 `regionScope(slots)` 兜底；取不到范围记 `scope` 的 log。验证：`朽→木@0` 在 森 上不再被采用；`replay-template.mjs 膨 --template 彭:null:1` 非 null 且 9 条桥与人工产物一一对上；原取法完整的 ⿰ 字抽 20 个产物与从前逐字节相同；拷 咖 伪 往 低 抛 不变；`pnpm test` 全绿。
- [ ] 2.3 测试 `app/test/operand-scope.test.mjs`：森／絮／腐 六个操作数的范围、膨 的 彭 在原取法与引导线取法下的范围对照、⿰ 原取法完整时不变、取不到范围时的记录。验证：新用例全过。

## 3. 按路径建模板与大者优先

- [ ] 3.1 `componentFor`／`componentBridgeTemplate`／`automaticComponentsFor` 支持下标路径（整数字符串槽位是 `[slot]` 的特例）：`slots` 按骨架路径前缀取；嵌套来源清单自顶向下、有来源即整体、排除目标字自身、按操作数引导框宽高比之差排序，每个操作数至多试 1.2 定下的来源数；`TWO_OPERAND_TEMPLATES=off` 退回只找整字来源。验证：森 的清单为 木@0、林@1（霖 焚 婪 顺序），絮 为 女@0.0、口@0.1、糸@1，腐 为 府@0（俯）、肉@1（肉）；20 个 ⿰ 字清单不变。
- [ ] 3.2 测试：三字的清单与排序、⿰ 不变、开关关闭。验证：全过。

## 4. 迁移、接缝与校验

- [ ] 4.1 模板循环按路径调用：`applyToScope` 走 2.1 的范围，多份模板顺序套用（后一份在前一份的桥集与结果上取范围），保护点累加；整字笔数不符时用累加的保护点跑 `recoverBridge`，修不好整体退回默认路径并记录。验证：森 套 木＋林 后笔数正确；`XG_DEBUG` 每份模板一行（路径、范围区域、来源、映射误差、采用与否）。
- [ ] 4.2 范围一致性校验接入 `applyToScope`：重切后含该操作数 ≥6 个引导点的区域集合须等于范围内的区域集合，不等则不采用并记 `scope-mismatch`。验证：把 木 的模板硬指到左下角时被拒；森 絮 腐 `draft-diff` 逐笔 ≤10、方向笔序同、`read.mjs` ✓。
- [ ] 4.3 配准量测：森／絮／腐／膨 每个操作数的「映射后切刀端点到最近目标凹角的距离」分布写 results.md（膨 已有：包围盒 18/18 ≤40、中位 12；均匀相似变换 14/18、中位 33——各向异性缩放才是对的变换）。超过 scale×0.1 的切刀占比 >20% 的操作数才试按操作数轮廓角点的相似变换，或启用 complete-stroke-junction-cuts 留下的逐条配对（`TEMPLATE_PARTIAL`，5.2 的机制）；都不需要则记「不需要」。验证：results 有数字与决定。
- [ ] 4.4 测试 `app/test/nested-operand-templates.test.mjs`：森（木＋林）、絮（女＋口＋糸）、腐（府＋肉）与人工产物逐笔 ≤10；膨 的 彭→彭@1 九条桥与人工产物相同、整字与冻结产物一致；霖 焚 婪 与冻结产物一致；`TWO_OPERAND_TEMPLATES=off` 时结果与修前相同。验证：全过，`acceptance-judgment` 既有断言不变。

## 5. 回归与文档

- [ ] 5.1 全套回归：`pnpm test`、`node scripts/production/check-review-gates.mjs`、`node scripts/production/check-generated.mjs` 抽样；全部草稿字关／开、167 字关／开（`replay-native-cuts.mjs` 同法），统计修好／弄坏／不变，写 results.md。验证：弄坏 0；森 由 3 笔错变 0，不再是 3→11；原取法完整的 ⿰ 字不变（膨 这类原取法收不全的字从「不用模板」变成「用对模板」，单列计数）。
- [ ] 5.2 文档：`.agents/skills/fix-glyph-candidate/SKILL.md` 现象速查加「⿱⿸⿺ 字的部件模板没用上／套错对象」（森 絮 腐 实例）与「⿰ 字部件笔画伸得远时范围取不全」（膨 实例）两行及 `XG_DEBUG` 查法；README 模板路径那一句同步（嵌套、大者优先、`TWO_OPERAND_TEMPLATES`）；`scripts/candidate-inspection/README.md` 随工具改动同步。验证：命令与开关名与代码一致。

## results

（实施时填写：样板修前对照、来源排序与宽高比差、引导线归属表与阈值、配准误差、关／开回放、回归结果。）
