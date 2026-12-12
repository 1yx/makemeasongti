# Tasks

前置（不计入任务）：dev 分支 `nested-operand-templates` 已于 2026-12-08 两次合回 main（`5be840cb`、`62bad7a6`，均归档）；dev 侧的重建没跑，并入本 change 的 3.3／3.4 一起做（用户决定）。第 1 组与 3.1／3.2／4.x 只新增文件，可先做但只跑测试、不跑流水线（新模块一进 `app/lib/bridges/` 就改算法哈希）。

## 1. 算法模块与人工标准夹具

- [x] 1.1 人工标准夹具：把仓库外 `~/Repositories/tmp/median-turn-exp/out/drawn-*.json` 整理成 `app/test/fixtures/hand-medians.json`（字、笔号、笔名、点集；练 1/2、东 3、乡 2、乃 1、编 3–12、元 4、七 2、化 4、光 6，共 19 笔；实施中补 紧 第 6 笔、纽 第 5 笔、纵 第 7 笔、纵 第 2 笔、贷 第 4 笔、绕 第 5 笔、腕 第 9 笔、资 第 2 笔、腕 第 12 笔，编 第 7 笔换成重画的，共 28 笔）。验证：`jq '.strokes[] | .char' app/test/fixtures/hand-medians.json` 列出 28 条，笔名与 `data/catalog.json` 的 sequence 一致。
- [x] 1.2 新模块 `app/lib/bridges/outline-median.mjs`：移植原型的路径解析（含平直段记录）、栅格化、四方向并行细化、骨架图（剪短支／去平行链／打断小环）、最长主路径、按笔名定向、转角切腿、逐站截面、直线腿贴正、钩腿、撇折接头、端帽、圆头尾巴、平滑与收点、输出简化；导出 `outlineMedian(strokePath, feature, {oldMedian})` → `{points, notes}` 与画板要用的 `strokeOutlineInfo(strokePath, feature, median)`（外缘段、视框）；常量集中在文件头，算法注释写清每步的规则依据。验证：`node --test app/lib/bridges/outline-median.test.mjs`。
- [x] 1.3 单元测试 `app/test/outline-median.test.mjs`：(a) 31 笔夹具（含 紧 6、纽 5、纵 7、纵 2、贷 4、绕 5、腕 9、资 2、腕 12、缎 6、缩 2、腐 5，实施中补）逐笔从 `data/auto`／`data/reviewed` 取轮廓，新中线相对人工标准的最大偏差 ≤16 单位、所有点在本笔内；(b) 细化回归：2 像素宽斜线（两个方向）、竖带、尖楔形、实心块的骨架完整（斜线像素数不变、竖带到两端）；(c) 直笔横、竖的端点在两端边界上、竖不向右上衬线鼓出。验证：`node --test app/lib/bridges/outline-median.test.mjs` 全绿。

## 2. 接入生成器

- [x] 2.1 `generate.mjs` 新增 `outlineMedianPass(result, entry, draft)`，包在 `generate()` 最外层两处 `return foldPass(junctionGuard(...))` 之外（`outlineMedianPass(foldPass(...))`；先合回 dev 的 `nestedGuard` 入口改动，不与之共行）：逐笔替换（草稿 `median_overrides`／手定端点跳过），替换前门禁（`strokeCoverage` 覆盖率 ≥60% 收点、无空笔、长度比 0.7–1.3），不通过沿用原中线并记原因；候选记 `median_source: 'outline-legs-v1'`、`median_notes`、`median_replaced`；`OUTLINE_MEDIANS=off` 时整段不跑且 `foldMedianPass` 恢复执行。验证：`XG_DEBUG=1` 生成 练 时日志列出 8 笔的替换说明；`OUTLINE_MEDIANS=off` 时 红 第 2 笔与从前逐点相同。
- [x] 2.2 候选字段透传验证（不改 `candidates.mjs`：候选是 `candidate = generate(...)` 整体展开，`app/server/index.mjs` 204 行）：`data/auto/练.json` 里有 `median_source`／`median_notes`／`median_replaced`，`data/reviewed` 产物仍只有三字段。验证：`jq '.median_source' data/auto/7ec3.json` 为 `outline-legs-v1`，`jq 'keys' data/reviewed/练.json` 为 char／medians／strokes；`node --test app/test/production-api.test.mjs`。
- [x] 2.3 更新现有回归的预期：`fold-notch.test.mjs`（练 第 5 笔改为新规则：撇段止于脚中段、不折回到笔尖）、`fold-legs.test.mjs`、`crossing-group.test.mjs`（绢）、`nested-operand-templates.test.mjs`（森 的中线与人工产物比、容差 10，改为与新规则一致：生成中线对该字 19 笔夹具之外的笔只验在本笔内与方向，或对人工产物的容差按笔名重定，记录实测偏差）；每条在 `OUTLINE_MEDIANS=off` 下保留旧预期一条。验证：`pnpm test`、`pnpm test:templates` 全绿。
- [x] 2.5 播放覆盖门禁随中线画法调整（design D8）：`uncoveredByMedians` 起收端顺延 50（geometry.js、raster-node.mjs 同口径）；`stroke-review.mjs` 不一致时的阈值 8000→10000（`measure.mjs` 的判定比对同步）；`undercovered-medians` 等用例按新阈值改预期。验证：`node --test app/test/undercovered-medians.test.mjs`，118 字抽样里新中线的复看率与旧中线持平（results 记数）。
- [x] 2.6 生成端其它回归按新规则改基线（任务 2.3 之外的：production、bird-shoulder、ren-shoulder、native-cut-repair、junction-guards、rejected-splits、crossing-rectangle、component-roundtrip、nested-operand-templates、enclosure-neighbours、folded-continuity、fold-median、crossing-bands、median-outside、stroke-correspondence、server-measure、production-api、batch-shard、stroke-prior）：中线与冻结产物逐点相同的断言改走 `assertMedianLikeProduct`（开关关闭且产物未刷新时仍逐点），按旧中线写死的几何预期逐条核对新线是否合理再改；`check-generated.mjs` 的中线比对同口径。验证：`pnpm test` 开关两种状态都全绿（除读实时审查记录的清单用例）。
- [x] 2.4 12 字回归（练 东 红 乡 系 口 鼎 乃 乙 飞 亿 边 女）与 dev 样板（膨 森）：新产物无出区点，钩类与旧中线差 ≤30、撇折类按两腿量；`nestedGuard` 的平分裁决（参考中线云距离低 3%、操作数外带偏 >40）在新中线上复验 膨 森 的套用结果不变；记录到 results。验证：`node scripts/production/check-generated.mjs` 对字集跑通，`XG_DEBUG=1 node --test app/test/nested-operand-templates.test.mjs` 的 `[nested]` 日志里 膨 森 仍套上／让出如前。

## 3. 已验收字刷新与三个字集重跑

- [x] 3.1 字表：`node scripts/candidate-inspection/tier1-radical-forms.mjs` 生成 `data/tmp/tier1-radical-forms.json`，取 form=月（r=130、74）、月（r=74）、贝、辶 四组写成 `data/tmp/rerun-moon-shell-20261208.charList.txt`（按字表顺序，一行一组），核数 83／49／66。验证：`wc -l` 与分组数一致。
- [x] 3.2 新脚本 `scripts/production/refresh-accepted-medians.mjs --file 字表 [--apply] [--backup 目录] [--jobs N]`：对字表里已验收的字逐笔重算、过门禁（点在本笔内、无空笔、长度比 0.7–1.3、`measure` 的缺失／溢出与原记录一致且 `median_uncovered_px` 不增加），通过的写回 `reviewed`（只改 medians）、更新 `reviews` 的 `glyph_sha256`／`product_sha256` 并加 `median_refresh` 来源、同步 `data/auto` 的 `glyph.medians` 与 `median_source`；写回前备份三份；预演只出报告（逐字：可更新／保留、每笔新旧偏差、门禁结论）。验证：预演模式运行后 `git status` 显示 `data/` 无变化；`--apply` 后 `assemble` 组装数不变、`validate` 问题数 0。
- [x] 3.3 刷新三个字集的已验收字：预演 → 确认报告 → `--apply --backup data/tmp/refresh-medians-20261208` → `node scripts/production/status.mjs` → `node scripts/build/assemble.mjs` → `node scripts/build/validate.mjs` → `node scripts/build/export-site-manifest.mjs`。验证：`build/validation.json` 的 `problem_count` 为 0，`coverage.json` 的组装数等于刷新后有效验收数，`git diff --stat data/reviewed` 只改 `medians` 行。
- [x] 3.4 重跑字集里未验收的字：`node scripts/production/drive.mjs --file data/tmp/rerun-moon-shell-20261208.charList.txt`，门禁通过的自动落盘、其余进复看队列并带原因；`status.mjs`、`assemble.mjs`、`validate.mjs`、`export-site-manifest.mjs` 再跑一遍。验证：198 字各有一条结果（刷新成功／保留并注明原因／自动落盘／进队列），`build/` 产物与 `auto-status.json` 反映更新。

## 4. 中线画板

- [x] 4.1 服务端 `app/server/median-lab.mjs`：`GET /api/median-preview?char=&stroke=` 校验字在目录、笔号在范围，取候选（或已验收产物）该笔的轮廓、笔名、产物中线，调用 `outlineMedian`（开关关闭时与产物相同），返回环、平直段、外缘段、骨架、视框、产物中线、新中线、起收点；只读。验证：`curl 'http://127.0.0.1:4410/api/median-preview?char=练&stroke=1'` 返回上述字段，`data/` 无变化。
- [x] 4.2 页面 `app/web/src/median-lab/MedianLabPage.tsx` 与页签「中线画板」（`App.tsx` tabs、`#/median-lab?char=&stroke=`）：2048×2048 视框、预载新中线、点击加点／拖动改点／双击删点／撤销／清空、滚轮缩放与空格拖动平移（触屏双指）、JSON 文本框双向实时同步、复制／下载、参考层开关（外缘、骨架、产物中线、网格、定位点）。验证：`pnpm --dir app/web build` 通过；无头浏览器打开 `#/median-lab?char=元&stroke=4` 预载 23 点，文本框删一点后画板 22 点。
- [x] 4.3 审查页加「在画板打开」链接（当前字、可选手号）；页面样式沿用现有 `styles.css`。验证：从审查页点链接进入画板并预载该笔。
- [x] 4.4 构建 `app/web/dist` 并提交；`node --test app/test/production-api.test.mjs` 覆盖新接口（有候选的字返回字段、目录外字 400）。验证：`pnpm test` 全绿，`dist/` 入库。

## 5. 文档与记录

- [x] 5.1 README「质量规则」补新规则与开关（`OUTLINE_MEDIANS`、刷新脚本、画板页）、目录速览加新文件；`GLYPHS.md` 记字集清单文件位置。验证：命令与开关名与代码一致。
- [x] 5.2 `.agents/skills/fix-glyph-candidate/SKILL.md`／`read-glyph-candidate/SKILL.md` 速查：中线问题先看 `median_source` 与 `median_notes`，用画板预载修正；SCRIPT-ISSUES 新条目记录三字集重跑结果。验证：技能文件引用的脚本存在。
- [x] 5.3 `openspec/changes/recompute-medians-from-outline/results.md`：人工标准偏差表、12 字回归、198＋81 字刷新／重跑清单、备份位置、回滚命令。验证：文件存在且数字与 `build/validation.json`、`coverage.json` 一致。

## 6. 实施中追加（用户在审查与画板上的反馈）

- [x] 6.1 纟部一组 81 字（审查页 URL 的 charList）：已验收 74 字按轮廓量刷新中线（`data/tmp/rerun-si-20261208.charList.txt`，备份 `data/tmp/refresh-medians-si-20261208*/`，报告 `refresh-medians-si-20261208.json`），未验收 11 字 `drive --retry` 重新生成（纱 绎 缤 等 5 字自动验收，其余留在复看队列并带原因：对应不确定、缭 第 6 笔捺区域并进横折与并块）。验证：81 字中线全是 `outline-legs-v1`，`accepted()` 74 字成立。
- [x] 6.2 撇折接头改按脚中段（design D9 ⑥、results 1）：紧 第 6 笔的手画指出自动线拐早了——折尖处多出的小腿使接头静默跳过。E＝撇收笔端边中点、N＝凹口（撇末站横向偏半笔宽）、M＝中点、A／S 为 M 在撇、折中线上的垂足；小腿并进接头；退化中线（总长 <20）不过门禁，`stroke-shape` 的转折分析对零长度中线不越界。验证：练 1、乡 2、紧 6 的 A／S 与手画偏差 ≤8；夹具增至 20 笔全过。
- [x] 6.3 折角切角与竖段斜度（design D10）：两条直线腿相接沿折角衬线边切角（离交点 0.2×中位笔宽），直线腿最终方向按测站中点拟合、1.5° 内才贴正。验证：编 5、编 9、乃 1 的拐角与手画各差 ≤3；`pnpm test` 开关两种状态 268/269。
- [x] 6.4 门禁放宽：长度比给短笔 40 单位绝对余量（繁 第 5 笔的点沿圆头尾巴多走 26 单位）；`refresh-accepted-medians.mjs --allow-playback-over`（素 索 肠 的播放覆盖超阈值全是衬线与折尖）；规格同步。验证：两组已验收产物 198／198、74／74 全部可更新。
- [x] 6.5 回归修正：`stroke-junction-validation/validate.mjs` 的人工数据指纹改逐文件喂 sha256（data/auto 360MB 后拼接超字符串上限抛 RangeError）；测试辅助 `helpers/medians.mjs` 的 data 路径；开关关闭时对已刷新产物的逐点比改走 `assertMedianLikeProduct`（遂 遗 绢）；`check-generated`／`check-transfer-targets`／`audit-templates` 的中线比对同口径。验证：`stroke-junction-validation`、`native-cut-repair`、`crossing-group`、`junction-guards` 开关两种状态全过。
- [x] 6.6 每次规则改动后重刷两组已验收产物、重新生成未验收字，重建索引／组装／终验／站点清单。验证：assemble 3995、validate 0 问题；月／贝／辶 数据已提交（`359af2fd`、`ed8d92dd`、`ea4c2e2e`），纟组数据与用户未提交的审查记录交织，留待用户一起提交。
- [x] 6.7 画板「保存」（用户：保存后存到 `./data`，不用再复制）：`POST /api/median-save` 写 `data/hand-medians/<字>.json`（按笔号、覆盖、删除、校验），预览回报已保存的笔并预载，「复制 JSON」「下载 JSON」删掉；审查页点页签「中线画板」带当前字的第 1 笔。验证：`node --test app/test/median-lab.test.mjs` 4 例（保存／覆盖／删除／拒绝，多笔文件的 JSON 合法）；无头浏览器从 `#/review?char=练` 点页签落到 `#/median-lab?char=练&stroke=1`，保存→重开预载→⌘S 覆盖→删除保存全通；`dist` 重建。

- [x] 6.8 纽 第 5 笔（用户在画板保存的竖：两端相连的直线）查出三个问题（design D12）：切口退化环算进墨迹（`pathToRings` 丢弃 <3×3 的环）、末端弯判量按贴正后的方向（改按真实走向）、直线位置取最小二乘质心（改过两端中点连线的中点）、端点取整后偶奇规则下可能出墨迹（沿中线收点）；纽 5 入夹具（21 笔），夹具测试改查门禁后的线。验证：`outline-median.test.mjs` 7 例；两组 2669 笔门禁 0 不过，103 笔与旧中线差 >3 的逐类看过都是修好；两组重刷 74／198，assemble 3996、validate 0，`pnpm test` 开关两种状态 274/274。

- [x] 6.9 修桥区方向反（用户发现 纷、绍「切分桥后的笔顺错误」，design D13）：刷新脚本与 `/api/repair` 按新产物中线重算了 `reversed`，改为按重新提取的追踪中线取并把产物中线反着存回；删 `generate.mjs` 的死代码；加 `app/server/candidate-directions.mjs` 与测试。验证：两组 273 个刷新过的候选重跑后修桥区画反的从 228 字降到 0（进 是用户自己的 16 桥草稿）；纟组备份原值对照 69/69 字一致；`pnpm test` 开关两种状态 276/276。

- [x] 6.10 捺脚不算墨迹（用户保存 纵 第 7 笔捺并确认规则，design D14）：捺／平捺的收笔不进脚（不拐进脚尖、不横着走到脚的右端），中线沿走势（过末三点的圆）延长到出墨迹处；纵 7 入夹具（22 笔）；加「捺脚不算墨迹」用例（纵 7、人 2、从 4、之 3、近 7）。验证：夹具全过（纵 7 偏差 5.7）；抽样 30 个捺带脚的 24 个全部改为顺势出点；两组重刷 75／198，assemble 3996、validate 0；`pnpm test` 开关两种状态 277/277。

- [x] 6.11 起笔定法（用户保存 纵 第 2 笔撇折，design D15）：起笔斜面里的骨架细刺（首腿短、曲线、有效测站不到六成）去掉，从第二条腿起点沿走向找端帽；起笔一侧端点取笔身中线反向延长与端帽的交点（收笔仍取中点）；纵 2 入夹具（23 笔）。验证：夹具全过（纵 2 偏差 3.5，贷 4 斜钩 5.7、绕 5 斜钩 5.2、编 7 4.5——用户看图后要求再调 贷 4、绕 5、编 7 并在画板上画了这三笔，走势改为局部走向为主 2:1 并加两条守卫，夹具 25 笔）；两组 2681 笔重算门禁 0 不过，831 笔变化（撇折 154、撇 309、平撇 51、提 74、点 82…）抽查 纷 4、胜 5、迭 1、贷 4、背 3、逮 6 都是去掉了起笔处的细刺；重刷 75／198，assemble 3996、validate 0；`pnpm test` 开关两种状态 277/277（三处按旧中线写的预期更新）。

- [x] 6.12 折笔的首腿与折角外尖的角刺（用户保存 腕 第 9 笔横撇，design D16）：横（竖、提）起头的首腿不按毛刺去掉、≥ 60 按直线量；直线腿接起笔一段是直的弯腿也切角；折角外尖的骨架角刺在「去掉后起笔段才符合笔名」时不当笔端。验证：腕 9 入夹具（26 笔）偏差 2.4，夹具全过；两组 2681 笔重算门禁 0 不过，128 笔变化（横撇 41 等），抽查 辽 1、望 3、迄 3、赢 3；重刷 75／198，assemble 3996、validate 0；`pnpm test` 开关两种状态 277/277。

- [x] 6.13 提的起笔瓣（用户保存 资 第 2 笔提，design D17）：瓣里的骨架端不当笔端、主路径取尾巴→提、量完腿后在瓣的根部沿瓣下去再上来（两臂各离中线 4–8），长度比门禁按去掉这一圈的长度判。验证：资 2 入夹具（27 笔）偏差 8.6，夹具全过；两组 2681 笔重算门禁 0 不过，带这种瓣的只有 资 2；重刷 75／198（资 2 换上，播放覆盖 5358→3746），assemble 3996、validate 0；`pnpm test` 开关两种状态 277/277。

- [x] 6.14 与 dev 的 median-bridge-witness 合并（design D18）：`outline-median.mjs` 冲突按 dev 增量并入（`profile`／`witness` 返回、BULGE_* 常量），两组用新刷新脚本重刷（中线不变、鼓包 0），复判预演 0 条新改写，8 条冲突记录复判通过；assemble 3779、validate 0；`pnpm test` 开关两种状态 286/286。
- [x] 6.15 急拐角出来那一点（用户保存 腕 第 12 笔竖弯钩，design D19）：弯腿靠拐角 0.3 倍笔宽内的中心点，在之后 0.3–1 倍笔宽是直线时投到这条直线上；腕 12 入夹具（28 笔）。验证：夹具全过（腕 12 偏差 0.7，化 4／光 6／元 4 的缓弯不变）；两组 2681 笔重算门禁 0 不过，8 笔小改（最大 4.7）；重刷 75／198，assemble 3779、validate 0；`pnpm test` 开关两种状态 286/286。
- [x] 6.16 横收笔的鳞不算墨迹（用户保存 缎 第 6 笔横，design D20）：腿中段两头都回到笔身宽的加宽（横收笔的鳞，竖落在横上的接合块同理）不算笔身——横、竖与折笔的直段按块外的站定直线、穿过块，曲线腿块里不取中点；缎 6 入夹具（29 笔）。验证：夹具全过（缎 6 偏差 2.7，紧 6／纵 7／编 3 不变）；两组 2681 笔重算门禁 0 不过，16 笔改动 > 3（最大 31.9）；重刷 75／198，刷新报告鼓包 0；复判预演通过→非通过 0 条、非通过→通过 6 条，`--apply --dry-run` 改写 0 条（中途按误报应用过 14 条，已回滚，见 median-bridge-witness D10）；assemble 3779、validate 0；`pnpm test` 开关两种状态 288/288。
- [x] 6.17 审查页加载时按需刷新（design D21）：`app/server/median-refresh.mjs`（`refreshChar`／`ensureFresh`），`/api/character` 返回前先换新中线（已验收产物三份一起换、未验收候选只换候选不自动落盘），候选记规则指纹、保留的记原因，方向标记不重算只核对，草稿钉住的笔不动，珌 跳过；批量脚本改调同一个函数（`--force`、`--data-dir`、已是新中线）；审查页写明保留／跳过的原因。验证：`median-refresh.test.mjs` 5/5、`median-refresh-api.test.mjs` 1/1、production-api 的修桥回待定与草稿覆盖两条守住；鲍（来源 鳍 鳞 稣 饱 胞 炮）与 煮（来源 赌 猪 赭 熟 熏 煞）按新逻辑刷新后生成结果与产物轮廓逐笔相同（煮 相差 ≤1 像素），`component-roundtrip` 的 钓、酗 改按数据判；`pnpm test` 开关两种状态 295/295

## Workflow follow-up

- 全部任务完成并复核后归档本 change（`openspec archive`），同步主规格 `glyph-median-recovery`。
- 后续提案：横撇、撇点、横钩、横折提等类型的画板抽审。「画板写回 `median_overrides`」划掉（用户 2026-12-11 定，见 7.3）：方向与中线的对错以规则为准，审查只判断切分、笔序、笔名，不按字覆盖；画板只收集人工标准。
- [x] 6.18 笔名先定走势（用户问 缎 第 7 笔横为何不像第 6 笔，design D22）：横、竖起头的第一条腿先按笔名定为直线，直不直按笔身站的中点判、不按骨架的转角；D20 的判块补「鳞收到末端」；再判直线的腿长下限降到 100。验证：缎 7 直线，与 缎 6 一致（夹具 29 笔全过，缎 6 偏差 1.7）；两组 2681 笔 7 笔改动 > 3（膏 3、8 竖，绰 5、紫 2、繁 9、绑 5 横），门禁 0 不过；重刷 273 字鼓包 0；`outline-median.test.mjs` 加「笔名先定走势」用例（8 笔）
- [x] 6.19 横在笔身头上的首腿也是起笔斜面细刺（用户保存 缩 第 2 笔撇折，design D23）：首腿短、曲线、与第二条腿起段走向差 30° 以上时去掉，从第二条腿起点找头顶边；横／竖／提起笔的折笔除外。验证：缩 2 入夹具（30 笔）偏差 3.0；两组 2693 笔只有 绣 2 撇折、赢 13 撇 改动（同一种细刺），门禁 0 不过，赢 3 竖折不变

- [x] 6.22 「口右下角横折到底」以底横下缘为底（用户：破 第 4 笔横折已经到底却报离底 11%，design D27）：`conventions.mjs` 的 bottomRight——竖脚到了底横下缘就不算不到底，竖脚在底横下缘以上才量离部件底；判据版本 conventions-2026-12-12.1。验证：conventions.test 5/5（破、苟 不报；鳢 仍报 70%；生产写入路径改用 鳢）；全量对照已验收 21 → 5、未验收 240 → 175
- [x] 6.21 画板保存写回（用户：帮 第 5 笔人工修复好后审查页没有跟进，design D26）：`app/server/hand-median-writeback.mjs`——保存后把这一笔换进存档候选（已验收的连产物与验收记录：修订、字形哈希、产物哈希同步）、以修桥草稿的 `median_overrides` 钉住（没有草稿就从候选的切分建）、点须落在区域轮廓内否则不写回（边上的点离轮廓不到 2 个单位时收进来并报告）、写回后状态回到待测由审查页重量；删除保存撤掉覆盖；`/api/median-save` 接上，画板页提示写回结果。验证：`hand-median-writeback.test.mjs` 5 条（未验收的字重新生成与刷新都保持手画的、缘 仍已验收、轮廓外不写回、边上的点收进来、删除撤钉）；median-lab 两组测试 16/16；帮 第 5 笔在页面上跟进
- [x] 6.20 斜切的起收边截短的测站不是笔身（用户保存 腐 第 5 笔竖，design D24）：定线用的笔身宽取有效站宽度的众数，笔身站两头都卡（0.9 倍到 1.1 倍 + 2）；按笔名先定的直线与骨架判成直线的腿，重定方向与共线判定只用笔身站，位置与末端弯不弯仍按原有的站。笔身站还要占有效站的一半以上、铺在腿的六成以上才启用（渐粗的腿、楔形的横不启用）。验证：腐 5 入夹具（31 笔）偏差 2.8、竖直、x=366；全量已验收 3795 字 36,660 笔逐笔对照改动前的模块，630 笔变动 >2（竖 265——亻的竖都是这一种起笔切法，横折 150，横 81，横折钩 54，竖折折钩 32……），门禁只翻转 1 笔（改前不过、改后过），没有新增不过；涉及的 579 字重刷 505 字换上新中线、74 字按原有规则保留（见 results 第 20 节）；`outline-median.test.mjs` 加「斜切的起笔边截短的端站不进定线」用例

## 7. 全量刷新（2026-12-12 已做；保留字与后果待办）

- [x] 7.1 模板迁移：第 16 节里 鲍 第 9／11／13 笔切法的变化查清多半是批量脚本按 D13 的同步重写了模板来源字的方向标记与区域中线（模板带着的「有向中线」就变了）；按需刷新与批量脚本都不再动标记，只核对方向（design D21）。鲍 的模板来源刷新后生成结果与产物轮廓逐笔相同、煮 相差不超过 1 像素；钓、酗 的回归钉改成刷新过的产物按轮廓重量后再比（`component-roundtrip`，与 `check-transfer-targets` 同口径）。珌 见 7.2
- [x] 7.2 珌（「必」模板来源）：重新生成 `scripts/radical-transfer-validation/inputs.json` 并复核 31 个移植目标，更新 `data/components/必.json`，再单独刷新它（2026-12-11，design D25）：批量脚本加 `--template-source`（`refreshChar` 的 `allowTemplateSource`）作唯一入口；`prepare.mjs` 给模板带五笔的笔名，`run.mjs` 的中线改按轮廓量规则现量（`OUTLINE_MEDIANS=off` 或门禁不过退回上游中线），自迁移回放的五条中线与已验收的 珌 逐点一致；`run.mjs` 生成 `preview.html` 时把内联的 `geometry.js` 对同目录模块的导入改指回 `technical-validation/`（`pixel-patches.mjs` 引入后预览页一直 404）；prepare → run → 浏览器报告 → check 全过（29 组五笔候选、28 自动，䎵 䛑 𩨲 三个复核）；`必.json` 按 `production/prepare.mjs` 同样的构造更新（哈希、中线、笔名；没有重建 catalog）。验证：珌 换 9 笔（偏差 19–65，备份 `data/tmp/refresh-medians-bi-20261211/`）；`median-refresh.test.mjs` 6/6、`component-roundtrip`、`production.test`（31 个迁移回归）、`check-transfer-targets` 三组全过（则 组要先把 28 个 ⿰贝 字按 D24 后的规则重刷，否则比较口径差 1 个单位）
- [ ] 7.3 保留字改为进复看队列，规则不让步（用户 2026-12-11 定：方向相反就是有错，不按字覆盖，也不按参考方向传 `direction`）。已验收产物里按笔名量出的新中线与现存中线方向相反的有 239 笔：平点 110／999 是规则错——起笔端归在「其余取高的一端、差不多高时在右上」，儒 第 7–9 笔都从右到左；其余是产物错——勇 第 3 笔、匣 第 2 笔名为竖实为横（口 被切成 ⊔ 和 ⊥），兔 第 4 笔横折的方向反。做法：① 平点的起笔端改在左端（与横同类），拿现成的 110 笔验证，这一类修好就不再进队列；② 按需刷新不再静默保留（design D21 修订）：修桥区方向与新中线不一致的字照样换上新中线，方向标记按新产物中线重取（修桥区的播放随之按笔名方向；人工在修桥页改过的方向若与之相反，也以规则为准，当初人工是对的就算规则错、回画板改规则）；重判后会带软标记或阻断的未确认自动落盘字也不为了保住自动通过而留旧线；只有门禁不过的字暂时留旧线。三类都把候选状态置为 needs_review 并写明原因，验收记录与产物不动；审查页在复看队列里列出它们，把旧线与新线并排画出来；③ 复看的动作只有两种：采纳新中线，或先修切分／笔序再按规则量；规则本身错的（如平点）回第 6 组按画板流程改规则，画板只收集标准、不写覆盖。验证：平点 999 笔里方向相反的降到 0 且夹具不退；按需刷新后三类字出现在复看队列里并带原因，产物里没有未说明的旧中线；全量已验收字再量一遍，方向相反的笔只剩产物错的那一类。【2026-12-12 做 ①②】① 平点的起笔端改在左端（outline-median 的定向与 shared 的 defaultReversed 同改）：已验收字 772 笔平点里方向相反的 103 → 1（寝，留给复看）；顺带改正 竖提 的起笔端——原先按「提类起笔在左端」，左端是竖的底，即 底 氏 的 竖提 中线从底往顶画，改按竖类取顶端。② refreshChar：修桥区方向与新中线不一致的，方向标记按重新提取的追踪中线重取（syncRegionDirections）后照样换；重取后仍不一致的、以及自动落盘未确认且重判后要求复看或带阻断的，不保留旧线，新中线只写进候选、候选置为待复看（row.status 为 queued，候选记 median_refresh.pending_review 与原因），产物与验收记录不动，由人按 y 采纳／n 退回；只有门禁不过的字暂时留旧线。页面给一句「新中线已换、待你采纳」。重取过方向标记的一律进复看队列（不直接换：人工在修桥页改过方向的也在此列，以规则为准后仍要人看一眼；进队列的候选来源哈希同步成当前的，页面上不必先重建）。97 个方向不一致的字：20 个直接换上（定向规则改正后不再不一致的），77 个进复看队列。全量已验收字再量一遍：3500 字重算（22 字的中线变了），197 字进复看队列（重判后要求复看或带阻断的自动落盘字），19 字门禁不过留旧线；队列合计 274 字（一级 176、二级 86、三级 12），发布文件里它们仍是旧线，见 results 第 25 节
- [x] 7.4 不再整体批量：审查页打开哪个字就刷新哪个字（design D21）；要预热时仍可用批量脚本（已支持 `--data-dir` 在副本上演练）。珌 以外没有拦路的东西
- [x] 7.6 全量重建（2026-12-12 凌晨，用户睡前授权「预演无问题就全量」）：预演 3795 字无异常后 apply，三片各 1265 字，备份 `data/tmp/full-rebuild-20261212/backup-s{0,1,2}/`（三份记录逐字备份）；更新 3467、保留 314、跳过 2（珌 已单独刷过；叆 的验收记录与存档候选对不上）、已是新中线 12；看得出的变化 26,166 笔；发布文件 2923 字的中线变了，清单指纹 f362a738，终验 0 问题（提交 4403bbac）。批量脚本每 100 字往 stderr 报一次进度（ca739b1b）
- [ ] 7.7 全量重建的后果要先定办法（待用户）：默认生成不再逐笔复现一部分已验收产物——生成的违例分里有「同部件先验」，先验按已验收产物的中线现算（stroke-prior 在生成时读 `data/reviewed`），全量换中线后先验随之变了。钉住「默认路径逐笔复现已验收产物」的测试因此红：`production.test` 的 鲍 第 9／11／13 笔（包 的撇、竖弯钩、横相接处差一个顶点）、`component-roundtrip` 的 煮 两条。候选办法：① 先验按来源笔画的轮廓现量（与模板中线同一思路，design D25），先验不再随产物刷新变；② 受影响的字按新生成重验收（用户过目）；③ 把「逐笔复现」的钉改成栅格差。定了再做 median-bridge-witness 3.7
- [ ] 7.8 复看页把进复看队列的字（候选的 median_refresh.pending_review）的旧线与新线并排画出来（任务 7.3 ③）：现在只有一句说明和 y／n，旧线在备份目录里；并排之后人在页面上就能判断是规则的错还是产物切分的错
- [x] 7.5 模板中线对应只按轮廓量比较（change template-correspondence-style-gap-allowance）：模板中线与目标区域的中线都按轮廓量现量后再比，门槛不动；回归脚本 `scripts/production/template-transfer-regression.mjs` 入库，全量对改动前的基线变为失败 14、变为成功 1（它的 results 第 2 节逐条归因）；上线即刻的差异是中线规则在不同字里的不一致（氵 的提、亸 的横撇、旁 的端点），按画板流程修
