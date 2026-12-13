# makemeasongti

宋体（文津 WenJin）笔顺数据生产系统：以 hanzi-chai 部件树与笔顺对应为结构来源，在文津原生轮廓上拆笔生成中线，人工修桥／修复模板批量迁移，产出覆盖《通用规范汉字表》全部 8,105 字的 makemeahanzi 兼容数据。

产物为 `{ char, strokes, medians }` 三字段（1024 坐标，y 向上，基线 900），组装到 `build/gsc_tier_{1,2,3}.txt`。来源、许可与第三方材料台账见 [PROVENANCE.md](PROVENANCE.md)。

## 当前状态

- 自动生成与审查管线已全量试运行：8,105 字候选、几何检查（1024 栅格合成差异）、自动验收落盘；异常进入修复队列并记录原因。
- 首批人工验收样本（一～十、国、建、凡、三、个、珌 等）已落盘；机器通过不等于人工验收，抽样播放核对仍在进行。
- 队列状态与组装覆盖率是不同快照。覆盖率与缺口见 `build/coverage.json`；全量质量闭环见 [ROADMAP.md](ROADMAP.md) Phase 3。

## 快速开始

依赖：Node.js 22+、本地 Playwright Chromium（批量驱动）；前端构建需 pnpm。

```bash
# 0. 构建前端（源码在 app/web，产物入 dist，已随仓库提交时可跳过）
cd app/web && pnpm install && pnpm build && cd ../..

# 1. 安装批量驱动依赖，准备字库目录与文津轮廓缓存（vendor/ 见 PROVENANCE）
pnpm install
node scripts/production/prepare.mjs
node scripts/production/prewarm.mjs          # 预提取全部轮廓（约 3 秒）

# 2. 启动后端（默认 4410，源码变动自动重启）
node --watch app/server/index.mjs
# 另开终端，在项目根目录启动 Vite 前端
pnpm --dir app/web dev                     # http://localhost:5177（同时监听局域网）

# 3. 无头批量驱动（生成→浏览器几何检查→安全补齐→自动验收）
node scripts/production/drive.mjs --gsc

# 4. 组装与终验
node scripts/production/status.mjs          # data/auto-status.json 队列快照
node scripts/build/assemble.mjs             # build/ + coverage.json
node scripts/build/validate.mjs             # build/validation.json
node scripts/build/export-site-manifest.mjs  # build/site-manifest.json（chinese-typing-practice.com 部首页的清单，schema 仍是 1、只加字段：每个已验收字的部首键与写法条目、219 个部首写法的字形；assemble 之后跑，--check 只校验）
```

开发时打开 `http://localhost:5177`，Vite 会把 API 请求代理到 `4410`；启动时会多打一行 `Network: http://<局域网 IP>:5177/`，iPad 在同一网络直接开该地址即可（带热更新）。只需运行已构建的页面时，执行 `node app/server/index.mjs` 并打开 `http://localhost:4410`。该地址也提供审查、描字和逐笔轮廓修复功能，iPad 同样可用局域网 IP 加 `4410` 端口访问。

## 快速审查（审图页）

`#/quick-review` 只展示 `data/ai-screen/<码点>.png`（AI 预审的审图页），按字表顺序逐张判定：`y` 通过、`n` 不通过（默认随即跳到下一张，可取消勾选），`j`／`k` 上下一张，`h`／`l` 上下翻页（每页 20 张）。每次 `y`／`n` 立即经 `/api/quick-review` 写入 `data/ai-screen/human-review.json`（按字记最新判定、图片 SHA-256 与时间，改判保留 `history`）；它不写 `data/reviews`，不参与验收。URL 参数 `char`、`page`、`auto=0`，以及与审查页同写法的 `charList`（只看字表里的字，按给出顺序排列）；都不给时从第一张未判的开始。

## 中线画板

`#/median-lab?char=元&stroke=4` 把一笔的轮廓放大到 2048×2048，预载按轮廓量出的中线（见下），在上面点击加点、拖动改点、双击删点（⌘Z 撤销、滚轮缩放、空格拖动平移，触屏双指缩放），文本框里的字形坐标 JSON 与画板实时双向同步；「保存」（⌘S）把中线写到 `data/hand-medians/<字>.json` 作为该笔的人工标准（每字一份、按笔号，同一笔再保存即覆盖，「删除保存」去掉），同时把这一笔写回该字的存档候选（已验收的连产物与验收记录）并以修桥草稿的整笔中线覆盖钉住——审查页打开即跟进，重新生成与按需刷新都不动它；手画的点须都落在这一笔的轮廓内，否则不写回并在页面上说明。再打开已保存过的笔时预载它（笔号上有 ●，可用「自动中线」换回）；参考层可开关外缘（无衬线侧）、平直端边、骨架、测站、现有产物中线、网格。审查页笔顺列表里每笔有「画板」链接；在审查页看着某个字时点页签「中线画板」，直接进这个字的第 1 笔。页面只写人工标准（`GET /api/median-preview`、`POST /api/median-save`），不写候选、草稿或验收记录。

## 笔名走势

`#/stroke-trends?name=横折钩` 展示全部 33 个笔名。每个笔名按轮廓中线的腿数、直曲和末端钩归类，例如 `直 > 直 > 钩`。类内沿中线等距取 25 点，起点对齐、按笔长归一。「下一个没看过的样例」先补没有有效样例的结构，再取距离同结构已看样例最远的笔。每笔距最近有效样例都在 5% 以内时，该结构达到取样覆盖。只有人工确认的字参与取样。保存、看过和需重看按笔记录；审查与画板链接直接打开对应笔号。画板上保存了手画中线的笔按保存的那条线归类，画板记录比索引新时增量更新。取样覆盖用于安排人工复核，中线和切桥质量另做验证。

索引离线生成：`node scripts/production/build-stroke-trends.mjs`（`app/lib/stroke-trends-index.mjs`：全部已验收字逐笔现场算中线，按核数分片并行（`--jobs n`），全量三到六分钟；按笔缓存量测结果——缓存键含原中线的长度，产物刷新过之后那部分要重量，规则与产物都不变时才只补新字；签名每次从量测结果现算，改签名规则也不用重量中线；`--chars 字表` 只处理这些字、`--force` 重算、`--json 报告`）。索引与缓存在 `data/stroke-trends/`，带规则指纹（中线规则加签名模块的源码哈希），可重建；索引入库、缓存不入库；规则一改页面只提示过期与生成命令，重新生成后再看。合并模式里可以把同一笔名下的几个类并成一组，存 `data/stroke-trends/merges.json`（入库）：成员按「字 + 笔号」记并附签名，同签名的新笔自动进组，可拆开。服务端 `app/server/stroke-trends.mjs`：`GET /api/stroke-trends`、`POST /api/stroke-trends/merge`、`POST /api/stroke-trends/unmerge`。

## 质量规则

- 自动检查完全通过即落盘 `automatic_pass`；仅有“笔画对应不确定”提示时仍须人工确认（`reviewed_pass`）。两者分开记录，人工记录不被自动验收覆盖。人工验收不再要求先完整播放一轮：点击验收（或 y／Enter）即视为人工确认，动画仅作核对手段。
- 已验收结果按最终内容冻结；算法或来源变化使未验收候选过期，重新生成后才可审查。
- 中线按轮廓量（`app/lib/bridges/outline-median.mjs`，OpenSpec recompute-medians-from-outline）：每一笔的中线只用该笔的轮廓与笔名决定——每条腿垂直于走向取截面、外缘（无衬线侧：横下、竖左、撇左、点右、提下）到内缘的正中，衬线不算墨迹，轮廓里外接框不到 3×3 的退化环（切口残留）也不算；横、竖起头的第一条腿先按笔名定为直线（直不直按笔身站的中点判，不按骨架的转角——骨架会爬进收笔的鳞）；直线腿的方向取测站中点的走向（离轴不到 1.5° 才贴正，横折钩的竖段常斜 2°）、位置过两端中点连线，两端延长到中心线出墨迹处；重定方向与共线判定只用笔身站（宽度在众数笔身宽 0.9–1.1 倍 + 2 之间、占有效站一半以上、铺在腿的六成以上；被斜切的起收边截短的端站不进，腐 5）；两条直线腿相接沿折角衬线边切角（离交点 0.2×笔宽；没有衬线边而拐角外侧是尖角的不切角、中线经过拐角，邢 5，外侧是圆角的才按角平分线切角；直线腿接起笔一段是直的弯腿同样切角（急拐角后 0.3 倍笔宽内的点落在横段上）；横、竖起头的折笔保留首腿，折角外尖里的骨架角刺不当笔端；提的起笔瓣不当笔端，在根部下去再上来），接弯腿处用并笔区里的骨架弧连接，撇折的撇止于脚中段、接头平行于脚左侧衬线边；捺脚不算墨迹，捺的中线沿走势延长到出墨迹处；撇的起笔在笔身中线反向延长与头顶边的交点上（起笔斜面里的骨架细刺不算）；横、竖与折笔的直段里，横收笔的鳞（衬线）、竖落在横上之类的加宽不算笔身，中线按块外的站定直线、穿过它（缎 6）；钩腿里带着笔身（竖与钩之间没切出拐角）时先把笔身切出来，没有钩的钩腿不出点、笔身走到脚（穆 11）；横、竖只有两条腿时短的那条不论粗细都是毛刺，中线沿直线走到头（滥 13）；提的收端鼓成圆头时沿笔身走向走到出墨迹处（廖 9）；折笔的最长路径没有拐角时（撇腿挂在横的右段下面）改取经过拐角、走向合笔名的路径，末腿短而不当毛刺（亸 6）；钩笔同理，最长路径没有拐角时改取末端拐出钩的（寝 11）；纯横、纯竖的主路径盖不住笔身（短横的鳞吃掉横身骨架，或并进来的别笔墨把最长路径带走）时按笔身中线走（飕 7、薜 16）；横的起笔落在竖上时从竖的右侧起笔（瀣 5）；竖折的末腿按直线量、脚不算墨迹（匜 5）；横身上搭着别笔的尾巴、量出的中线离开笔身中线时按笔身中线走到两头（蜒 9，上扬的横不换）；撇折的折腿宽度一站站只涨一成多地鼓上去再回落时按块外笔身站再判一次直线（辍 2、东 2）；撇点的收端带脚，补圆头尾巴时走向不转（屡 10）；竖弯钩的横段末尾并进钩里的测站不取（七 2）；验收的逐笔检查并入读字的名形强判据（折笔没有转折、钩笔没有钩、横竖斜得与笔名相反、横竖撇拐大弯 → 可疑笔、要求复看）；部件模板的中线与目标各区域的中线都按轮廓量现量后再比对应，门槛不动（template-correspondence-style-gap-allowance）；钩沿自身上下边的中心线；圆头尾巴沿尾巴中心线弯到尖。生成器在定稿前替换每一笔（部件模板接管的笔也替换，草稿整笔覆盖或手定端点的笔不动），门禁不过（像素覆盖收点后仍有采样点不达标、长度不是原中线的 0.7–1.3 倍）的沿用追踪中线并记 `median_notes`；候选记 `median_source: outline-legs-v1`。旧的「跟着骨架走」的中线算法已删（2026-12-13，用户定：新算法全部取代），没有回退开关。50 笔人工标准（`app/test/fixtures/hand-medians.json`）的偏差 ≤16（`node --test app/test/outline-median.test.mjs`）。按笔名看起笔、中段、收笔与整线的误差分位：`node scripts/production/standard-errors.mjs [--json 报告.json]`。已验收产物只换中线用 `node scripts/production/refresh-accepted-medians.mjs --file 字表 [--apply --backup 目录 --json 报告]`（切分桥、轮廓、笔序不动，验收记录与候选同步，预演只出报告）；审查页打开一个字时（`/api/character`）也会按同一套逻辑把它换成新中线（已验收产物三份记录一起换、未验收候选只换候选、先备份，候选记规则指纹，保留与跳过在页面上写明原因；`MEDIAN_REFRESH=off` 关闭）。刷新只换中线、不动桥与区域：报告每字的区域鼓包数（见下），不据此保留；`median_uncovered_px` 只留作诊断。- 几何检查：1024 栅格合成缺失／溢出各 ≤3 像素、无空笔画／碎片、中线采样点位于对应笔画内（试运行参数，校准见 `scripts/tolerance-calibration/`）。碎片只计面积 ≥20 px 的连通分量，针尖切成 1–2 px 的噪声岛不算；中线越界按采样点所在像素的覆盖率 ≥50% 判定，生成端按 ≥60% 预先收点（中间点向离边界足够远的锚点收，端点向邻点整数步最多 4 单位），见 `app/lib/bridges/median-coverage.mjs`，回归 `node --test app/test/raster-geometry-gates.test.mjs`。
- 区域鼓包见证（OpenSpec median-bridge-witness）：验收判据问的是「中线能不能解释自己那笔的区域」，不是「所有带盖住了多少墨」——并集覆盖对归属错不敏感，错桥只挪动哪笔拥有哪块墨。每笔按腿、以产物中线为参考量两侧半宽，笔身内部（端帽、腿交界留边之外）某一侧升起超过笔身 1.6 倍、又在腿结束前回落到 1.3 倍以内的，是别笔的墨被切给了这一笔（绿：自动桥经 pinch 点切成 O–B、B–F，竖钩顶上的三角归了横，第 6 笔横下侧 15→37→15）；单腿笔名（横竖撇捺点提）的鼓包阻断 `region_bulge`，折笔腿的先进可疑笔，模块算不出中线的笔记证据不足（`witness`）。候选记 `stroke_witness`（判定时按当前轮廓重算，`outline-median.mjs`），页面「显示宽度带」把带外的墨露出来、鼓包处涂红，说明栏给笔号、侧、半宽与笔身宽度。播放覆盖面积 `median_uncovered_px` 只留作诊断，不再参与判定与页面／进程内一致性比对。标定 `node scripts/production/check-region-bulge.mjs`，回归 `node --test app/test/region-bulge-witness.test.mjs`。
- 已验收字撤回重判（OpenSpec folded-stroke-median-sampling 2.3c）：`node scripts/production/retract-regenerate-rejudge.mjs --select` 选出四类字并报数字（A 自动通过未确认、产物命中名形强判据或与存档候选对不上；B 人工确认过且强判据；C 人工确认过且对不上；D 机器复判的 needs_review 而产物还在）；`--apply --drive` 把旧产物与记录备份到 `data/tmp/retract-<日期>/` 后撤回——A、D 新候选全过则重新自动落盘，B、C 要人按 y——存档候选标过期，`drive.mjs` 按生产同一条路重建；`--report` 出每个字的结果。
- 笔数与五类笔顺码以 TSV／hanzi-chai 展开为准（两者 8,105 字全量一致，并经 GF 0023-2020 原件抽样核对）；不采用 makemeahanzi medians 的笔数。
- 部件切法约定（`scripts/convention-validation/` 的统计）：口、日的左竖到顶、到底（角块归竖）；口的右下角按位置——左旁的窄口横折脚落在底横上缘，其余横折到底；艹、木的横竖交叉块归竖。已验收数据里违反 1–3%。验收侧按此逐笔检查并报笔号（`app/lib/conventions.mjs`，不新增阻断原因码、不改算法哈希）；生成侧在模板迁移违反约定时退回默认路径，或在该角补一对原生凹角端点的桥重切（`corner-convention-repair.mjs`，`CONVENTION_REPAIR=off` 关闭）。
- 交点切刀就地取材与中线方向：默认路径出结果后，共用了被弃原生切刀端点的后加桥会试换回原生切刀按草稿路径重切（笔数不符时再去掉一对共端点的原生切刀凑回），只在笔数／提取／栅格门禁通过且逐笔违例分（名形旗标、同部件先验笔长不符）严格下降、改动不涉及模板槽位也不重排对应时采用（`native-cut-repair.mjs`，记 `native_cut_repair`，`NATIVE_CUT_REPAIR=off` 关闭）；方向语义明确的笔名与有向中线主方向相反的笔（竖自下而上一类）翻转方向，只在矛盾消失、相邻笔先验不变差、名形违例不增加时采用（`direction-repair.mjs`，记 `direction_repair`，`DIRECTION_REPAIR=off` 关闭）。验收侧把方向相反的笔并入逐笔检查并报笔号（`stroke-shape.mjs` 的 `directionContradictions`，不新增阻断原因码）；对照工具 `scripts/candidate-inspection/draft-diff.mjs`，规模扫描 `direction-scan.mjs`。三条原生切刀围成三角的二选一按位置定约定：单人旁肩（竖挂在撇上）归竖 95.5%，生成侧改取让竖拿到肩块（`junction-guards.mjs` 的 `junctionOwnerRepair`，记 `junction_owner_repair`，`JUNCTION_OWNER_REPAIR=off`）；其它位置（还 遂 一类）没有约定，仍靠手修。同模块还有 L 角补原生端点对并删折角切刀（`junction_pair_repair`，`JUNCTION_PAIR_REPAIR=off`）、跨切刀交点的长桥去桥并按页面「向上投影」的几何加竖刀（`projected_cut_repair`，`PROJECTED_CUT_REPAIR=off`）。部件模板没用上时，候选 `log` 里有「模板 X→Y@s 匹配失败：阶段：原因」（槽位取不到范围、切刀配不上、重切校验、异常），`XG_DEBUG=1` 同步打印；两操作数结构（⿱ ⿸ ⿺ ⿿）也列出同位置已确认来源并尝试匹配（`TWO_OPERAND_TEMPLATES=off` 关闭），但**不做桥迁移**——槽位范围只有左右结构的取法，套到上下结构上会取错对象（森）；候选 `log` 记「没有槽位范围取法」（`TEMPLATE_LR_GATE=off` 可解除这条门槛，只为回退），等按引导线归属取范围的 nested-operand-templates 落地。也不借来源中线作引导线（`SLOT_GUIDE_FALLBACK=on` 才开，实验里对 ⿱⿸⿺ 字不可靠）。
- 嵌套操作数模板（`operand-scope.mjs`）：⿱⿸⿺⿿ 的字按部件树自顶向下找同名的已确认来源——节点有来源就整体套用（森 → 木＋林，不把 林 拆成两个 木），没有才拆到下一层（絮 → 女＋口＋糸）；来源按操作数引导框宽高比之差排序，每个操作数至多试 3 个、每字至多 12 份（`TWO_OPERAND_TEMPLATES=off` 退回只找整字来源）。范围只按「该操作数各笔的骨架引导线落在哪些区域」取（≥6 点或半数以上入选，没有引导点的区域只在邻居都已入选或落在入选区域包围盒里时入选），重切后操作数的引导点须 ≥80% 落在重切出的区域里、落到外面的每个区域不足 6 点，否则不采用（`scope-mismatch`）。⿰ 的原取法收不全时（部件笔画伸得远，膨 的 彭 只有 3 条轮廓）先试另一槽位的补集、再试引导线归属，记 `component_templates[].scope`；原取法完整时 ⿰ 一字不变。套上嵌套模板或补集的字再跑一遍不带它们的默认路径：逐笔违例分（名形旗标、同部件先验不符、对应不确定、后加长桥替换原生短切刀的处数）不带的严格低才让出（平分再比参考中线云距离，低 3% 以上），只靠补集套上的替换了原生短切刀也让出，让出记 `nested_fallback`。
- 已登记逐笔先验（实验，默认关闭）：从已验收产物收割与其他部件无接笔的部件实例（`node scripts/production/build-stroke-priors.mjs`，索引在 `data/priors/`，可重建、入库），按部件配准到候选字后逐笔比墨迹归属与中线（位置、长度、方向），结论 pass／fail／partial 带笔号、缺段与去向。`STROKE_PRIOR=report` 只把结论附在判定上；`enforce` 时先验通过且没有其他可疑的候选可自动落盘，`POST /api/prior/recheck {chars}` 批量重判（不重建候选）。判定层不在算法哈希清单里。标定：`node scripts/production/calibrate-stroke-priors.mjs`。

## 修桥操作日志

成功保存的修桥操作追加到 `data/bridges/wenjin-{十六进制码点}-log.jsonl`。新记录为 `schema: 2`，包含字形来源 `hash`、操作类型、所选区域，以及实际修改前后的桥坐标、笔顺、方向、区域数和切口策略；`added/removed` 根据服务端最终结果计算，包含合并时补出的交叉桥。桥坐标保持原生 1024 坐标，不依赖界面端点字母。

保存、撤销、补桥、删桥、合并、重排、反向、恢复自动桥及恢复笔顺分别记录操作类型。`order_changed/reversed_changed` 比较实际值；未改变内容的保存仍有记录，但变化标志为假。失败请求和仅点击选中端点／区域不记为成功修改。旧记录保留，缺失坐标不推测补写。

## 目录速览

| 路径 | 内容 |
|---|---|
| `app/server/` | 统一服务：React 前端 + 生产／修桥／人工修复／描字全部 API（:4410）；列表查询走状态索引（毫秒级） |
| `app/web/` | Vite+React+TS 前端：审查（含内嵌修桥）／描字／逐笔轮廓修复／快速审查／中线画板／笔名走势 |
| `app/lib/` | 字库展开、拆笔、桥模板、中线（追踪与按轮廓量）和验收规则 |
| `scripts/production/` | 目录准备、轮廓预提取、无头批量驱动、状态聚合与抽检、已验收产物只换中线（refresh-accepted-medians）、笔名走势索引（build-stroke-trends） |
| `scripts/*-validation/` | 各阶段验证脚本与报告（字库、迁移、Phase 2、笔数差异、原件核对） |
| `data/reviewed/` | 已验收三字段（产品数据） |
| `data/auto/`、`data/reviews/`、`data/bridges/`、`data/manual/` | 候选和审查、修桥及描字记录。仓库跟踪部分候选，队列快照见 `data/auto-status.json` |
| `data/hand-medians/` | 中线画板保存的人工标准：每字一份 `<字>.json`，按笔号排的 `{stroke, feature, points, saved_at}`，坐标同 `medians`（1024 栅格、y 向上） |
| `data/stroke-trends/` | 笔名走势：索引 `index.json` 与按笔缓存 `cache.jsonl`（`build-stroke-trends` 生成，可重建、不入库）；合并组 `merges.json`（入库） |
| `build/` | 发布组装产物与覆盖／终验报告 |

详细结构见 [STRUCTURE.md](STRUCTURE.md)，需求与流程见 [PRD.md](PRD.md)，进度见 [ROADMAP.md](ROADMAP.md)，部件与部首的来源见 [RADICALS.md](RADICALS.md)。

## 许可

最终许可待定案（见 [NOTICE.md](NOTICE.md) 与 PROVENANCE）；发布包不含任何 vendor 原始输入。
