# Proposal

## Why

现有中线来自追踪器（骨架追踪）加一串折笔补丁：起笔头处沿头顶边绕一小段、撇折在折尖「走到帽中心再折回」、横折拐角被肩部衬线顶出鼓包、钩不沿钩自己的中心线。用户逐笔手画了 20 笔标准（练 1/2、东 3、乡 2、乃 1、编 3–12、元 4、七 2、化 4、光 6；实施中又在「中线画板」上保存了 纽 第 5 笔、纵 第 7 笔、纵 第 2 笔，共 23 笔），规则已经定型：**每条腿的中线只用它自己的两条边量——垂直于走向取截面、外缘（无衬线侧：横下、竖左、撇左、点右、提下）到内缘的正中；直笔两点一线到两端边界；直线腿相接沿折角衬线边切角（切角线离交点 0.2×笔宽）、接弯腿处用骨架弧连接；直线腿方向按测站中点拟合、离轴不到 1.5° 才贴正（横折钩的竖段与其外沿平行）；撇折的撇止于脚中段、接头平行于脚左侧衬线到折中线；钩沿钩自己的上下边取中到最低点再回向钩尖；圆头尾巴沿尾巴中心线弯到尖。** 仓库外的原型（`~/Repositories/tmp/median-turn-exp/median-recompute.mjs`）对这 20 笔的偏差全部 ≤16px、多数 ≤7px，而现有产物对这些笔的偏差是 45–140px。需要把这套规则搬进仓库，让它成为产物中线的来源，并提供页面继续收集人工标准。

## What Changes

- 新模块 `app/lib/bridges/outline-median.mjs`（原型移植，零依赖）：只用逐笔轮廓与笔名算中线——栅格化、四方向并行细化（不会像 Zhang–Suen 那样吃掉 2 像素宽的尾巴与钩尖）、骨架图与最长主路径、按笔名定向、切腿、逐站截面量中线（中点 3 站平滑、被并笔块隔开的续段）、直线腿按测站中点定方向（1.5° 内贴正、末端弯掉按曲线）、折角切角、钩腿、撇折接头（脚中段）、端帽（须与腿走向斜交）、圆头尾巴、折返点与游程清理；骨架端点延伸、断口桥接、打断所有的环、主路径优先真端点。
- `generate()` 定稿前用新规则替换**每一笔**的中线（模板接管的笔也替换；草稿 `median_overrides`／手定端点的笔不动），候选记 `median_source` 与逐笔说明；`OUTLINE_MEDIANS=off` 关闭。原有的折笔收尾（走到帽中心再折回）在新规则启用时不再执行。
- 新脚本 `scripts/production/refresh-accepted-medians.mjs`：对已验收产物**保留切分桥与逐笔轮廓，只替换中线**——重算、过门禁（采样点在本笔墨迹内、无空笔、长度比合理）、备份后写回 `data/reviewed`，同步更新验收记录的产物哈希与候选；不通过的字保留原中线并列出。
- 三组字用新规则重跑并进 `build/`：一级字按康熙部首写法分组（`data/tmp/tier1-radical-forms.json`）的 月（肉部写作月 74 + 月部 9 = 83）、贝 49、辶 66，共 198 字；加上用户审查中的纟部一组 81 字（审查页 URL 的 charList）。已验收的走刷新脚本（门禁不过的字保留；`--allow-playback-over` 放行播放覆盖超阈值——新中线不进衬线与折尖，衬线大的字基线抬高），未验收的按页面流程重新生成（`drive --retry`：门禁 → 自动落盘或留在复看队列并带原因）；之后重建状态索引、assemble、validate、站点清单。
- web 新增页签「中线画板」：把仓库外的画线 demo 移植进现有页面（`#/median-lab?char=&stroke=`）——该笔轮廓放大到 2048×2048、预载新规则中线、点击加点／拖动改点／双击删点／撤销／缩放平移、文本框与 SVG 实时双向同步、「保存」把字形坐标 JSON 写到 `data/hand-medians/<字>.json`（每字一份、按笔号，覆盖／删除；再打开预载已保存的）、参考层（外缘、骨架、现有中线、网格）。
- 文档：README 质量规则与目录速览、SCRIPT-ISSUES、修字技能速查补新规则与开关名。

## Capabilities

### New Capabilities
- `outline-stroke-medians`：逐笔中线只由笔画的轮廓与笔名决定——按腿量截面中点、直笔取直、拐角与接头、钩、圆头尾巴的规则，以及生成器替换中线、草稿覆盖优先、候选记录来源；含 web「中线画板」页面的行为（预载、绘制、实时同步、导出）。
- `accepted-median-refresh`：对已验收产物只替换中线（保留轮廓与切分桥）的批处理：门禁、备份、验收记录与候选同步、失败保留，以及重跑后 `build/` 产物的更新。

### Modified Capabilities
- `glyph-median-recovery`：「折笔中线顺两腿走到笔尖帽中心再折回」一条被新规则取代——新规则启用时折笔中线按两腿各自量取、撇折的撇止于脚中段经接头到折中线、不再折回到笔尖；折角到笔尖距离的门控只作为诊断记录保留。

## Impact

- `app/lib/bridges/`：新模块（自动进入 `algorithmHash`，全部未验收候选过期一次）；`generate.mjs` 收尾；`fold-median.mjs`／`acute-fold-median.mjs` 在新规则启用时不再替换中线（保留代码与开关，`OUTLINE_MEDIANS=off` 时恢复旧行为）。
- 候选字段：`median_source`、`median_notes`；验收记录新增 `median_refresh` 来源字段；`data/reviewed`、`data/auto`、`data/reviews`、`auto-status.json` 在刷新与重跑后变化。
- web：`app/web/src/median-lab/`（TSX）、`App.tsx` 页签（从审查页切过去带当前字的第 1 笔）；服务端 `app/server/median-lab.mjs` 与 `GET /api/median-preview`、`POST /api/median-save`；新数据目录 `data/hand-medians/`；`dist` 重新构建。
- 测试：新单元测试（23 笔人工标准为夹具——19 笔画线页手画＋紧 第 6 笔、纽 第 5 笔、纵 第 7 笔、纵 第 2 笔在「中线画板」上画后保存，偏差阈值 16px，按门禁后的线查；合成形状的细化回归；画板服务端的保存／覆盖／删除与拒绝）；现有 `fold-notch.test.mjs`（练 第 5 笔）、`crossing-group.test.mjs`（绢）、`fold-legs.test.mjs` 的预期按新规则改；`pnpm test` 全绿。
- 数据与产物：198＋81 字重跑（已验收刷新 198＋74，未验收重新生成 11），`build/gsc_tier_*.txt`、`coverage.json`、`validation.json`、`site-manifest.json` 重导出。
- 不在范围：横撇、撇点、横钩、横折提、横折弯钩、横斜钩、竖折等类型尚无人工标准——按同一规则产出，全量跑完后用「中线画板」逐类抽审；画板暂不把画线写回草稿（`median_overrides`），作为后续提案。
