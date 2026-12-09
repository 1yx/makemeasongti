# Design

## Context

- 中线现在在 `generate()` 里由追踪器给出（`extract` 的 medians），之后经交叉修复、肩部接缝、模板与重试多次重建，收尾由 `foldMedianPass`（走到帽中心再折回）与 `trimSerifJog`（直笔起收笔不绕衬尖）处理；最终 `glyph = {char, strokes, medians}`，`strokes` 是逐笔轮廓路径。部件模板接管时 `templateMedian(slot)` 直接替换中线（`generate.mjs` 约 1257 行）。
- 验收绑定：`reviews/{码点}.json` 的 `glyph_sha256 = sha256(JSON.stringify(glyph))`、`product_sha256`（glyph＋bridges＋order＋reversed）；`candidates.accepted()`、`bridge-store` 的冻结判断、`assemble.mjs` 都用 glyph 哈希比对——改中线就会让验收记录失配，必须同步更新记录与候选。
- 算法哈希 = `app/lib/bridges/*.mjs` 等文件的 内容哈希（`context.mjs`），新模块放入该目录即自动纳入；所有未验收候选随算法哈希变化过期。
- 仓库外原型 `~/Repositories/tmp/median-turn-exp/median-recompute.mjs`（约 700 行，零依赖）与 20 笔人工标准（`out/drawn-*.json`：练 1/2、东 3、乡 2、乃 1、编 3–12、元 4、七 2、化 4、光 6）已验证：偏差全部 ≤16px；12 字回归无出区点。
- 字集口径：`data/tmp/tier1-radical-forms.json`（不入库，由 `scripts/candidate-inspection/tier1-radical-forms.mjs` 生成）里 `form` 为 月（r=130 肉部写作月，74 字）、月（r=74，9 字）、贝（49）、辶（66）。
- web 为 Vite+React+TS 的 hash 路由单页（`app/web/src/App.tsx` 的 `tabs`），服务端 `app/server/index.mjs` 按 `url.pathname` 分发，页面通过 `shared.ts` 的 `api()` 调用；`dist/` 随仓库提交。

## Goals / Non-Goals

**Goals:**
- 新规则成为产物中线的唯一来源（除草稿手定），且对人工标准的偏差保持 ≤16 单位（原型时 20 笔，现 22 笔），并有测试守住。
- 已验收字在不动轮廓与切分桥的前提下换上新中线，验收记录、候选、状态索引、`build/` 产物保持一致、可回查、可回滚。
- 画板页面成为继续收集人工标准的工具，画板预载的中线与产物里的那一条严格一致。

**Non-Goals:**
- 不改切分（桥）、笔序、对应；不为尚无人工标准的笔名类型（横撇、撇点、横钩、横折提、横折弯钩、横斜钩、竖折等）单独调规则——按同一规则产出，之后用画板逐类抽审再提提案。
- 画板不把画线写回草稿（`median_overrides`）。
- 不删除 `acute-fold-median.mjs`／`fold-median.mjs` 的帽中心与两腿按区域量规则（留作关闭开关时的旧行为）。

## Decisions

**D1 新模块 `app/lib/bridges/outline-median.mjs`，原样移植原型的算法，接口只两样输入。**
`outlineMedian(strokePath, feature, {oldMedian?})` → `{points, notes}`，输入是该笔的轮廓路径字符串与笔名，不读旧中线（旧中线只在门控失败时作回退）。模块内含原型已验证的部件：路径解析（M/L/H/V/Q/T/C/S/Z → 环，记录平直段）、扫描线栅格化（scale 2）、四方向并行细化（简单点删除、端头受保护——Zhang–Suen 会把 2 像素宽的尾巴与钩尖从两端吃掉）、骨架图（端点／交叉簇／链、剪短支、去平行链、打断小环）、最长主路径、按笔名定向、转角局部极大切腿（±40px 弦、≥45°）、逐站截面（外缘侧规则）、直线腿贴正与位置取中位数、钩腿竖直截面与最低点、撇折接头（B=脚内切圆心、A=撇中线延长线与过 B 平行于脚左侧衬线边的交点）、端帽（射线命中→顶点邻近→中点邻近三层）、圆头尾巴行进、轻度平滑与收点、输出简化（近共线点去掉、保留拐点）。
理由：原型已对 20 笔验证，重写会引入回归。备选「在 `acute-fold-median.mjs` 上继续叠规则」被否：那一串规则针对追踪中线的缺陷打补丁，不解决横竖衬线、钩、圆头尾巴，且越叠越难守。
前置：dev 分支（`.worktrees/dev`）`nested-operand-templates` 未提交改动涉及 `generate.mjs`（入口 `nestedGuard`、`matchComponent` 范围、`component_templates` 字段）、`candidates.mjs`、`left-ren-template.mjs` 与新模块 `operand-scope`／`region-scope`；本 change 的代码改动在其合回 main 之后开始，算法哈希只失效一次。
依赖：`pathToRings` 从 `median-turn.mjs` 的原型搬入本模块（或 `shared.mjs`）；不再依赖 `scripts/upstream-vector-validation/tool.mjs` 的多边形近似。

**D2 接入点：`generate()` 最外层返回，包在 `foldPass` 之外，整体替换。**
（`trimSerifJog` 与 `trace('定稿')` 在 `generateOnce` 内的 1396–1397 行；交叉修复、肩部接缝、模板与重试都从 `generateOnce` 重建中线，`foldPass(junctionGuard(...))` 是 `generate()` 对 `generateOnce` 结果的最后两层，161、172 两处 return。所以放在 `generate()` 的两处 return 上再包一层 `outlineMedianPass(foldPass(junctionGuard(...)))`，与 dev 分支 `nested-operand-templates` 在 `generate()` 入口插入的 `nestedGuard`（老 137 行处）和 `matchComponent` 范围取法不共行；本 change 等 dev 合回 main 后再 apply。）
新增 `outlineMedianPass(result, entry, draft)`：对每一笔，草稿有 `median_overrides[k]` 或手定端点的跳过；`outlineMedian(glyph.strokes[k], entry.sequence[k][0])` 成功且门禁通过则替换；记录 `median_source: 'outline-legs-v1'`、`median_notes: {k: notes}`、`median_replaced: [笔号]`、失败原因。`OUTLINE_MEDIANS=off` 时整段不跑。新规则开启时 `foldMedianPass` 不再执行（`foldPass` 改为恒等），`trimSerifJog` 可保留（它只裁直笔末端衬尖的小绕行，新规则下本就没有）。模板接管的中线（`templateMedian`）同样被替换——模板决定轮廓与笔序，中线由轮廓决定。
门禁（替换前）：`strokeCoverage(path)` 的覆盖率 ≥60% 的收点规则（`median-coverage.mjs`）、无空笔、长度比 0.7–1.3；整字栅格测量（缺失／溢出）不变因轮廓不变。
理由：所有重建 `glyph.medians` 的步骤都在此前完成，收尾替换不会再被覆盖；关掉开关即回到旧行为，便于 A/B 与回滚。候选对象是 `candidate = generate(...)` 整体展开（`app/server/index.mjs` 204 行），新字段自动进入 `data/auto`，不改 `candidates.mjs`。
与 `nested-operand-templates` 的耦合（合并后必须重验）：`nestedGuard` 重跑不带嵌套模板的路径，用「各笔中线到参考中线的云距离」做平分裁决（低 3% 才让出）和「操作数之外的笔中线带偏 >40」，阈值在追踪中线上调；`app/test/nested-operand-templates.test.mjs` 把生成 森 的中线与人工产物（旧算法中线）比、容差 10，新规则下要重定基线；样板 膨 在月字集里，两边重跑顺序为 dev 先、本 change 后。

**D3 已验收字刷新脚本 `scripts/production/refresh-accepted-medians.mjs --file 字表 [--apply] [--backup 目录]`，不撤记录重建。**
与上次「撤记录重建再人工验收」不同：轮廓、桥、笔序不变，只换中线，所以不必人工重新验收切分。流程：读 `data/reviewed/字.json`（`{char, strokes, medians}`）与 catalog 的笔名 → 逐笔 `outlineMedian(strokes[k], feature)` → 门禁同 D2，另加「`measure` 的缺失／溢出与原记录一致、`median_uncovered_px` 不增加」→ 通过的字：备份原 `reviewed`／`reviews`／`auto` 三份到备份目录，写 `reviewed`（只改 `medians`，仍为三字段），用 `hash(JSON.stringify(glyph))` 更新 `reviews` 的 `glyph_sha256`、`product_sha256`，并在记录上加 `median_refresh: {version, at, strokes}`；同步 `data/auto/{码点}.json` 的 `glyph.medians` 与 `median_source`；不通过的字保留并入清单。
理由：验收哈希绑定 glyph 内容，三处必须一起改，否则 `assemble` 会跳过该字、页面会判冻结失配。备选「撤记录→重新生成→自动验收」会重跑切分与所有守卫，产物轮廓可能变化，且需要人工复看，与用户「保存原有的切分桥，只对中线做修改」相悖。
之后：`node scripts/production/status.mjs`（索引重建）、`assemble.mjs`、`validate.mjs`、`export-site-manifest.mjs`。

**D4 字集里未验收的字按正常流程重新生成。**
新模块进入算法哈希后这些候选自动判 `stale`，`node scripts/production/drive.mjs --file <字表>` 走页面同一流程（生成→栅格检查→安全补齐→自动验收），门禁通过且无不确定对应的自动落盘，其余进复看队列并带原因。字表文件由 `tier1-radical-forms.mjs` 的输出生成（`--groups` 选 月／贝／辶 四组），存到 `data/tmp/` 并把清单内容记入 results。

**D5 画板：新页签 `median-lab`「中线画板」+ `GET /api/median-preview?char=&stroke=`。**
服务端新模块 `app/server/median-lab.mjs`：校验字在目录、笔号在范围，取候选（或已验收产物）该笔的 `strokes[k]`、笔名、产物中线，调用 `outlineMedian` 得新中线（开关关闭时与产物相同），并返回外缘段、骨架、视框（原型 `make-draw-page.mjs` 的 `outerEdgeByRule` 与视框取法搬成共享函数）。页面 `app/web/src/median-lab/MedianLabPage.tsx`：SVG 2048×2048 视框、点位编辑（点击／拖动／双击删／撤销／清空）、滚轮缩放与空格拖动平移（触屏双指）、JSON 文本框双向实时同步（输入即解析重绘、重绘时回写带保护）、参考层开关、`#/median-lab?char=&stroke=` 可从审查页「在画板打开」跳转；「保存」见 D11。只写人工标准，不调用候选、草稿、验收的写接口。
备选「把 demo 的独立 HTML 直接放进 `public/`」被否：不能共享目录与候选数据、不能预载产物中线、与现有导航割裂。

**D7 接入点改在 generateOnce 的定稿处（实施中修订 D2），模板对应处把追踪中线按同一规则量过再比。**
只在 generate() 最外层替换会留裂缝：模板中线（来自已验收产物或别的生成结果）在 generateOnce 里参与槽位对应（derived-template 的 cloudCost、包围盒配准）并直接当该槽位的中线，模板是新的、内部追踪是旧的，一比就被静默弃用（木→禾 派生模板在测试里即如此），刷新已验收产物后生产也会撞上。所以 outlineMedianPass 在定稿前（trimSerifJog 之后）执行，generate() 里的折笔收尾在新规则开启时不跑；`extract()` 在桥搜索里跑成百上千次，不能在那里重算，改为 derived-template 的 match 把候选的追踪中线按同一规则量一遍（按路径缓存，`outlineMedianForStroke`）再与模板中线比。
代价是后面按中线打分的守卫（嵌套守卫的参考云距离平分裁决、方向守卫等）看到的都是新中线：阈值是在追踪中线上调的，合并后要用 膨 森 絮 等样板复验；迁移边界修复（geometry.js 的 repairBoundaryEdges 按最近中线归属缺口像素）会把补丁归到另一笔（牌 的第 2／3 笔），轮廓的覆盖不变、冻结产物不受影响（刷新只换中线），但「无草稿重建与冻结产物逐点一致」一类的核对在开关开启时对这些字不再成立，只在关闭时验。

**D8 播放覆盖门禁随中线画法调整。** `median_uncovered_px`（离所有中线超过 40 单位的墨迹像素）的阈值 8000／12500 是在伸进起笔头的追踪中线上定的；新中线不进衬线、撇折不到笔尖，覆盖带外在每笔起收处多出几百像素，基线抬高约 1.6 倍（123 字抽样 p50 4592→7313）。两处调整：① 覆盖带在每条中线起收端顺延 50 单位（geometry.js 与 raster-node.mjs 同口径）——旧中线伸进起笔头、顺延出去是空白，计数只降不升，新中线正好盖住衬线；② 118 字抽样按 strokeReview 本来的口径量：现阈值下需复看的从 9 字涨到 19 字，全部来自 uncovered（与参考不一致的 suspect 笔两种中线都是 8 字），把不一致时的阈值从 8000 提到 10000（新中线 >10000 占 5%，旧中线 >8000 占 4%），一致时仍 12500。

**D9 实施中补的骨架鲁棒性（原型在这些形状上会丢腿或乱走，刷新 198 字时暴露）。** ① 骨架端点延伸：四方向并行细化从四个方向同时蚕食，端头每轮退 1 像素、两侧每轮共退 2 像素，两侧相遇时端头已退掉约半个笔宽；粗端（半宽 ≥ 7 单位）的骨架终点沿末端走向在墨迹里续到快出墨迹处（射线上半宽 ≥ 端点的 0.6）。膏 第 9 笔横折的竖腿只剩 62 单位、比右上角起笔头的毛刺（63）还短，最长路径就选了毛刺。② 断口桥接：细尾巴接圆头的颈口（脯 第 11 笔的点）细化后两侧骨架相距 ≤ 20 单位、连线全程在墨迹里且半宽不低于两端较小者的一半的，连起来。③ 打断所有的环（原只打断周长 ≤ 80 的）：宽笔身里细化剩下一张 2 像素宽的梯子网，节点全是交叉、没有端点，不打成树最长路径就在网里打转。④ 主路径选择：有真正骨架端点（kind 为 end）参与的路径里最长的一条达到全局最长的 85% 以上就取它——圆头里的网边缘互连成的路径会把真尾巴丢掉（脯 第 11 笔），而钩尖、横的左端常带小环或小簇、打断后是交叉簇而不是端点（膀 第 13 笔），只有它们参与的那条长得多时仍取全局最长。⑤ 出去又绕回原处的游程删掉（网眼间绕一圈）、起收端折返点删掉。⑥ 测站中点站内斜交判据：端帽须与本腿走向夹角 ≥ 25°（嚭 第 5 笔曾把竖段右侧 119 单位的直边当端帽）；测站从中点向两端走，中点站无效时从最近的有效站出发；被并笔块隔开的续段只朝腿的自由端找（中间腿两端都是交接块，越过去就续进邻腿）。
细化实现改为查表＋边界表：删除规则与原型逐像素一致（629 笔核对），一笔从 170ms 降到 9ms，整字生成只比原来多约 20%。

**D10 折角切角与竖段斜度（2026-12-09 用户在画板上指出）。** 用户对 练 的横折钩画法：横止于拐角前、接头「与衬线平行」、竖段「与外沿平行」——核对已有人工标准（编 5、编 9、乃 1）都如此：拐角不是两中线的尖交点，切角线平行于折角衬线边、离交点 0.2×笔宽（编 5／编 9 约 8.8、乃 1 约 14.6）；竖段不贴正到竖轴（练 的那笔斜 2.2°）。实现：直线腿的最终方向按测站中点做主成分分析，离轴不到 1.5° 才贴正（骨架拟合的 8° 贴正只用于量测站）；拐角切角线取拐角外侧离交点最近、不与两腿平行的平直边链方向，切点 A1＝P−a·u、A2＝P＋b·v（a＝c/|u×e|，b 使 A1A2 ∥ e），横段去掉 A1 之外的投影点、下一段去掉 A2 之前的。

**D11 画板保存（2026-12-09 用户要求「保存后把中线 JSON 存到 ./data，不用再复制」）。** `POST /api/median-save`（`{char, stroke, points}` 或 `{char, stroke, remove: true}`）写 `data/hand-medians/<字>.json`：每字一份，`{schema: hand-median-v1, char, strokes: [{stroke, feature, points, saved_at}]}` 按笔号排，一点一行、一笔一行便于看 diff，先写临时文件再改名；同一笔再保存覆盖，删到没有笔画时删掉文件。校验与预览共用「字在目录、笔号在范围」，另加至少两个点、坐标是绝对值 ≤1500 的数字对，被拒时什么都不写。预载顺序：该笔已保存 → 预载保存的中线并在笔号上标 ●（可「自动中线」换回），否则预载自动中线——保存过的人再打开先看到自己画的那条，不会以为丢了。「复制 JSON」「下载 JSON」按钮删掉。审查页切到画板：`App.tsx` 的页签在 `review` 路由且 URL 带 `char` 时指向 `#/median-lab?char=<字>&stroke=1`，其余页签仍恢复各自最近一次的地址。

**D12 退化环与直线腿的定线（2026-12-09 用户在画板保存 纽 第 5 笔：竖是两端相连的直线，删掉了算法在并笔处鼓出的那个点）。** 三个原因叠加：① 轮廓里切口留下的 1×1 退化环（已验收 4191 字里 10729 个，去掉后 40530 笔没有一笔还剩多个环）在栅格上凿出 2×2 像素的缺口，细化从缺口长出 30 多长的斜刺，主路径绕进去，中线在并笔处鼓出 8——`pathToRings` 丢弃外接框两边都不到 3 的环（全是退化环时留最大的那个）；② 「末端弯了」的判量用的是贴正后方向的截面法向，斜 4° 的竖带沿它量两端「同向移动」24，整条竖被当成曲线——改按贴正前走向（`d0`）的法向量；③ 直线位置原取中点的最小二乘质心，微弓的带与用户画的两端连线差 5——方向仍取中点主成分，位置平移到两端各 12% 测站中点连线的中点。另：取整后的点按偶奇规则精确判一次是否在本笔内，不在就沿中线往邻点收（最多 4 单位）。夹具测试改为查生产路径（`outlineMedianForStroke` 门禁后的线）并断言门禁通过。回归：两组 2669 笔门禁 0 不过；与旧中线差 >3 的 103 笔逐类核过，都是旧线被长刺带偏（胡 7 横折钩从衬线尖起笔漏掉整段横、肛 5 横沿上缘爬进衬线三角、避 3 撇中段三角绕行、纳 6 撇并笔处鼓包）。

**D13 区域方向标记的约定（2026-12-09 用户发现 纷、绍 在修桥区笔顺「不对」）。** 现象是方向反：笔序没错，7 笔里 6 笔倒着画。`reversed[区域]` 是修桥区的约定——相对「按当前切分桥重新提取的追踪中线」要不要反转，`bridgeState` 每次重新提取后套它定展示方向，追踪中线多数本来就与书写方向相反（原标记多为 true）。刷新脚本与 `/api/repair` 换中线后把它改成相对新产物中线来算（产物已是书写方向，算出全 false），候选自身自洽但修桥区拿它配新追踪中线就全反了：刷新过的 272 字里 228 字如此，没刷新过的 200 字抽样 0 笔反。按用户定的修法：两处不再按新中线重算，改为按重新提取的追踪中线取（`app/server/candidate-directions.mjs` 的 `syncRegionDirections`，与 generate 里 `defaultReversed` 同一算法；用纟组最早备份里 69 字 656 笔的原值验证完全一致），再把产物中线按标记反着存回区域中线；写回前核对修桥区展示方向与产物中线一致；`generate.mjs` 里那段改 `result.reversed` 的是死代码，删掉；加测试 `candidate-directions.test.mjs`（人工标准的字、纷 绍 与本地刷新过的候选在修桥区的方向）。不做「修桥区对没变过的区域直接用候选存的区域中线」那种稳健方案（用户明确不要）。

**D14 捺脚不算墨迹（2026-12-09 用户在画板保存 纵 第 7 笔捺并确认规则）。** 保存的前 11 点与算法相同，只有收笔不同：算法拐进捺脚左下的尖角，用户改为顺势向右下、止于捺脚下缘的出墨迹处 (967.4,−23.1)。机制：测站走到脚口时骨架拐弯（中线走向约 54° → 竖直向下），钻进脚尖那条窄瓣，宽度 97→62→49→…→11 一路变窄；往外走测站只在宽度变大时停（并笔块），变窄当作笔尖继续；转角约 39° 不到切腿门槛。而且原有行为不一致——抽样的捺里有的拐进脚尖（纵、从），有的横着走到脚的右端（人、八），看骨架主路径挑了哪条枝。规则（用户确认）：捺脚不算墨迹，中线不进脚，沿自身走势延长到出墨迹处。实现 `trimFootAlongCurve`：末腿是曲线腿、笔名带「捺」时，最宽有效测站在腿的后 45% 且之后宽度塌到六成以下即判脚；取峰前两站的三个中点（各隔 7 站）做圆，沿圆走到出墨迹处再回 1.5（端点所在像素覆盖率才够）；端帽阶段跳过该端。纵 7 新收笔 (970,−18)，相对手画偏差 5.7。抽样 30 个捺：带脚的 24 个全部改为顺势出点，不带的（大、天、迷 6、送 6）不变；两组 2681 笔重算门禁 0 不过，与旧中线差 >3 的 128 笔全是捺／平捺。

**D6 测试夹具：人工标准入库（初版 20 笔；实施中补 纽 第 5 笔、纵 第 7 笔，共 22 笔）。**
`app/test/fixtures/hand-medians.json`（字、笔号、笔名、点集）由仓库外的 `out/drawn-*.json` 整理而成，作为 `outline-median.test.mjs` 的回归：每笔新中线相对人工标准的最大偏差 ≤16 单位、全部点在本笔内；另加合成形状的细化回归（2 像素斜线、竖带、尖楔形不被吃掉）。现有 `fold-notch.test.mjs`（练 第 5 笔）、`fold-legs.test.mjs`、`crossing-group.test.mjs`（绢）按新规则改预期，并在 `OUTLINE_MEDIANS=off` 下保留旧预期各一条。

## Risks / Trade-offs

- [尚无人工标准的笔名类型可能产出不合理中线] → 规则本身是几何的（按腿量中点、按名定向），不依赖笔名穷举；用画板逐类抽审，发现偏差再补规则（提案里已列为后续）。
- [算法哈希变化使全部未验收候选过期] → 这是既有机制；只重跑三个字集，其余候选在下次被访问时按需重建（页面已处理 `stale`）。
- [刷新已验收字改变产物内容但未经人工复看] → 门禁保证点在墨迹内、长度与覆盖不劣化；备份可整批回滚；预演模式先出报告；22 笔人工标准证明规则与用户意图一致。
- [细化与截面计算的成本（每笔 ~0.1–0.6 秒）] → 生成一字的额外开销约 1–3 秒，批量 198 字可接受；刷新脚本可并行；若全量 8105 字重跑过慢再优化（栅格 scale 降为 1.5 或跳过直线笔的骨架）。
- [原型代码风格（单行、长函数）与仓库不一致] → 移植时按仓库风格拆分并补注释，算法常量集中到文件头；测试先行再搬家。
- [关闭开关的旧路径仍要可用] → `OUTLINE_MEDIANS=off` 下 `foldMedianPass` 恢复，相关旧测试保留。

## Migration Plan

1. 合入模块与测试（开关默认开），`pnpm test`、`test:templates` 全绿。
2. 刷新脚本先预演三个字集的已验收字，出报告；确认后 `--apply`（带备份），重建索引、assemble、validate、site-manifest。
3. `drive.mjs --file` 重跑字集里未验收的字，复看队列按原因处理。
4. 构建前端 `dist`，画板页签上线。
回滚：开关置 `off` 恢复旧行为；已验收字用备份目录整批还原三份记录并重建索引与 `build/`。

## Open Questions

- 画板将来是否把画线写回草稿（`median_overrides`）并触发重建——留作后续提案。
- 产物是否要携带中线来源（三字段 schema 之外）——目前放在候选与验收记录里，`schema.ts` 不变。
