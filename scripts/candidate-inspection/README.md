# 候选检查工具（只读）

全部脚本从项目根目录运行，读取 `data/` 与本机服务（`:4410`）的回读接口，不写候选、草稿或验收记录（`generate-memory.mjs`／`stages.mjs` 的生成只在内存中完成）。命令行的字参数可以直接写成字串。

| 脚本 | 用途 |
|---|---|
| `trace-median.mjs 字 笔号=手描序号… [--apply]` | 把 data/manual 里手描的中线平滑成中线覆盖（折尖保持锐利、区域外的点收进轮廓、端点对齐候选），--apply 写入草稿并重建 |
| `crop.mjs 图.png x0 y0 x1 y1 输出.png` | 放大查看渲染图局部 |
| `read.mjs 字 [字…] [--cand 候选.json] [--all]` | **读字**：逐笔判断哪里错（名形矛盾、直笔带折、折笔无转折、钩缺失、区域带岔、中线出区），末行给 ✓／✗、错笔与机制归类；读法见 `.agents/skills/read-glyph-candidate/SKILL.md`，修字流程与案例见 `.agents/skills/fix-glyph-candidate/SKILL.md` |
| `render.mjs 字 [字…] [--cand 候选.json] [--out 目录]` | 候选渲染成 PNG：各笔区域按笔号着色、切分桥红色、中线带起止点与笔号；同时打印有向中线 |
| `render-raw.mjs 字 native\|桥集JSON out.png` | 渲染任意桥集的区域切分（不带笔序），看原生桥或试验桥集 |
| `sheet.mjs 字串 [--out 目录]` | 多字缩略图表（每张 8 字），标题带自动判定摘要，用于快速浏览一组字 |
| `geometry.mjs 字 候选.json…` | 审查页同一栅格器测量缺失／溢出／空笔／碎片／中线越界，并核对折钩撇笔的揭示单调性 |
| `prescreen.mjs chars.txt [--out 结果.json]` | 字表全笔揭示单调性预检（不是裁决） |
| `stages.mjs 字… [--bridges] [--deep] [--semantic] [--no-templates]` | 原生桥切分 → 生产同路径 generate（默认／deep／deep+semantic）→ 桥搜索单独重放 |
| `generate-memory.mjs 字… [--deep-only] [--no-templates] [--out 目录]` | 内存重跑并与落盘候选比较桥集，输出候选 JSON 供渲染／测量 |
| `decode-editor.mjs 字` | 解码修桥区当前显示的端点标签与桥（人工标记 `9AOM`、`+HD −EF` 的对照） |
| `probe-regions.mjs 字 候选.json x,y …` / `rect:x0,x1,y0,y1` | 探测点的墨迹归属（哪些笔的区域包含它），核对交叉带、横外段 |
| `radical-stats.mjs` | GSC ⿰ 字的部件统计：左右槽部件数、Unicode 编码分类、左部首字数与有效验收数 |
| `tier1-radicals.mjs [--unihan 文件] [--out 文件] [--check]` ／ `--slice Unihan_IRGSources.txt [--zip Unihan.zip]` | 一级字按康熙**部首号**分组：读入库的 Unihan 18.0.0 kRSUnicode 切片（inputs/），写 data/tmp/tier1-radicals.json（撇号→部首的简化形式，按字记进 marks）；`--check` 与现成的分组比对，不同则退出码 1；`--slice` 重做切片 |
| `tier1-radical-forms.mjs [--top N]` | 一级字按部首**写法**分组（在 data/tmp/tier1-radicals.json 的部首号分组上，把部首落到目录里的部件写法：氵／水、扌／手、火／灬……），输出 tier1-radical-forms.json 与前 N 组的字表、未验收清单到 data/tmp |
| `radical-forms.mjs`（模块，不是脚本） | 部首写法的定位规则，只有这一份：`tier1-radical-forms.mjs` 与 `scripts/build/export-site-manifest.mjs`（站点清单）共用。`tablesFromSlice` 从入库切片建部首表；`RadicalForms.locate` 严格定位（藏在下一层的带同层同写法的操作数路径 `paths`，站点清单按它把部件拆到那一层）、`locateVariant` 单一种写法的键里补认变体部件（王 对 玉、雨字头、阝）、`classify` 给一个键的一批字定写法。单测 `app/test/radical-forms.test.mjs` |
| `simulate-semantic.mjs chars.txt` | 内存模拟「默认启用语义恢复」对未验收字阻断的解除情况 |
| `replay-template.mjs 目标字… --template 来源字:来源槽:目标槽 [--strokes 起笔-止笔]` | 用已确认来源独立重放模板，与落盘候选比较受保护桥集合与逐笔轮廓／中线 |
| `nested-operands.mjs --plan 字… ｜ --scope 字… ｜ --registration 字… ｜ --catalog` | 嵌套操作数模板的量测（只读）：`--plan` 按大者优先会套哪些操作数、来源按宽高比差排序、嵌套清单；`--scope` 每个操作数按引导线归属取到的范围（区域、包围盒、轮廓、接缝）与逐区域归属表；`--registration` 首选来源的切刀按包围盒配准后到目标凹角的距离分布；`--catalog` 全目录非 ⿰ 两操作数字里操作数有来源的字数与来源数分布。阶段里真正的范围看 `XG_DEBUG` 的 `[operand-scope]` 行，对照守卫看 `[nested]` 行 |
| `draft-diff.mjs 字… [--verbose] [--json 文件]` | 人工草稿与默认路径逐笔对照：内存重跑默认路径（不带草稿），列出与人工验收产物的桥集差异并归类（后加桥替换原生短切刀、跨交点连桥、二选一／三角及其位置（亻肩／竖挂斜／竖尖伸出斜笔）、L 角处可补的未采用原生端点对、跨切刀交点的长桥、方向、对应、逐笔中线距离），末行给完成标准；`--all-drafts [--jobs N]` 跑 `data/bridges/` 全部草稿字并汇总，`--stored 字…\|@字表\|accepted` 只对落盘候选量两种特征（量测用，不重跑） |
| `direction-scan.mjs [字串\|@字表] [--accepted] [--backlog] [--json 文件]` | 方向语义扫描：对落盘候选的最终中线跑 `directionContradictions`（点、撇、捺、横、竖、提及其起笔的折笔与有向中线主方向相反），统计命中字与笔；缺省字表为全部已验收字 |
| `replay-native-cuts.mjs 字串\|@字表 [--plain] [--json 文件] [--jobs N] [--switches a,b]` | 生成侧守卫关／开对照：按默认路径（服务端同款模板，深度＋语义）内存各生成一次，比较逐笔违例分（名形旗标、先验不符）与守卫记录，汇总修好／弄坏／不变；`--switches` 选要对照的开关（缺省 NATIVE_CUT_REPAIR，交点守卫 JUNCTION_OWNER_REPAIR／JUNCTION_PAIR_REPAIR／PROJECTED_CUT_REPAIR） |

端点标签规则：修桥区默认只显示角端点，标签是角端点列表的 base-36 序号（0–9、A–Z、10…）；四码（如 `9AOM`）表示四个端点两两成矩形的四条桥，`+XY` 建桥、`−XY` 删桥。
