# Tasks

## 1. 字表输入与工具入库

- [x] 1.1 在 `scripts/candidate-inspection/lib.mjs` 增加统一的字表参数解析：位置参数为字串或 `@文件`，文件支持连写一行与一行一字，去空白、去重、保序，目录外的字报出但不中止。验证：`node --test app/test/charlist-args.test.mjs` 覆盖 `那鳞`、连写文件、一行一字文件、含目录外字符四种输入。
- [x] 1.2 把 `/tmp/gsc/status.mjs`、`review.mjs`、`uncovered.mjs`、`missing.mjs` 收进 `scripts/candidate-inspection/`（`charlist-status.mjs`、`charlist-flags.mjs`、`uncovered.mjs`、`missing-ink.mjs`），改用 1.1 的参数解析与 `lib.mjs` 的 `read`/`candidates`。验证：对 `那鳞` 各跑一遍，输出与 /tmp 版本一致（状态行、标记行、缺失／溢出数）。

## 2. 审图页渲染

- [x] 2.1 `candidateSvg()` 增加可选项：宽调色板（≥24 色）与区域编号叠加；`render.mjs` 默认不启用。验证：`node --test app/test/render-palette.test.mjs` 对 麟（23 笔）断言相邻笔号颜色两两不同且图中出现区域编号文本；`render.mjs 麟` 的默认输出与改动前逐字节一致。
- [x] 2.2 实现桥端点聚簇取窗：按 60px 聚簇、外扩 40px、按桥数与面积排序取前 N（默认 6），无桥的部件以包围盒兜底。验证：对 磨 的落盘候选取窗，必有一个窗同时包含 Q(717.8,600.1) 与 O(776.2,600.1)；对 鳞 必有一个窗包含米交叉的四个端点 (657.4,636.9)(719.9,635.9)(602.1,607.2)(743.4,607.2)。
- [x] 2.3 实现审图页拼页：同一 SVG 的多视图网格（左全字 1024，右 N 窗，窗标题「笔 a × 笔 b @(x,y)」），经 `svgToPng` 出一张 PNG。验证：`node scripts/candidate-inspection/ai-screen.mjs 那鳞 --prepare` 在 `/tmp/ai-screen/` 生成 9CDE.png、90A3.png（文件名为 hex），PNG 尺寸固定且每窗标题可读（测试用 `read` 读回人工确认一次并把尺寸写进测试断言）。

## 3. prepare 入口

- [x] 3.1 `ai-screen.mjs --prepare`：逐字 `GET /api/character` 回读（stale 则由页面同流程重建后取新 revision），读取 `data/reviews/<hex>.json` 的 `ai_prescreen`，`revision` 与 `glyph_sha256` 都一致的字跳过并报告「已审」，`--limit N` 控制本批出图数。验证：对 `那鳞` 连跑两次，第二次报告两字已审且不产生新 PNG；手动把一份记录的 revision 改掉后再跑，该字重新出图。
- [x] 3.2 prepare 同时打印每字的标记表：笔号、笔名、中线起止、`read.mjs --all` 的强判据行、`charlist-flags` 的可疑笔。验证：输出包含 鳞 第 16 笔的「横撇」行与其中线起止。

## 4. 记录与索引

- [x] 4.1 `ai-screen.mjs --write '<json>'`：校验每字的 `revision`/`glyph_sha256` 与当前候选一致（不一致拒写并标注），把 `{verdict, per_stroke, model, at, revision, glyph_sha256}` 合并进 `data/reviews/<hex>.json` 的 `ai_prescreen`（保留全部既有字段，无记录时新建只含该字段的文件），然后调用与 `index.updateStatusIndex` 等价的重建。验证：`node --test app/test/ai-prescreen-record.test.mjs` 用临时数据目录断言：已有 `decision/confirmed/reason` 的文件写后这些字段逐字不变；`accepted()` 与 `canApprove` 在写入前后结果相同；revision 不一致时拒写。
- [x] 4.2 `app/server/status-index.mjs` 的 `rowFor()` 增加可选字段 `ai`（取 `ai_prescreen.verdict`，且仅当 revision 匹配时），`scripts/production/status.mjs` 重建同样带上；`/api/catalog` 的 `rows` 透传该字段。验证：`node scripts/production/status.mjs --check` 通过；对写有 pass 的字 `curl /api/characters?chars=<字>` 返回 `ai:"pass"`；候选重建后该字 `ai` 为空。
- [x] 4.3 回归：`/api/review` 写入人工决定后 `ai_prescreen` 仍在。验证：在 `app/test/ai-prescreen-record.test.mjs` 里追加用例，模拟一次 `reviewed_pass` 写入后读取文件断言 `ai_prescreen` 未丢。

## 5. 汇总表与校准门

- [x] 5.1 `ai-screen.mjs --summary <字表>`：输出汇总表（字｜机器状态｜AI 判定｜错笔），排序 fail → unsure → pass，未审与过期字单列注明原因；`--calibration-threshold <比例>`（默认 0.2）高于阈值时 pass 行标「未展示（校准未达标）」。验证：用临时目录构造 fail／unsure／pass／过期四类记录，断言顺序与标注。
- [x] 5.2 `ai-screen.mjs --calibrate`：取人工记录 `decision==='needs_review'` 的全部字作为校准集，统计「AI 判 pass ∧ 人工退回过」／「人工退回过且 AI 已审」，输出字集、各字 revision 与比例。验证：对尚未跑过预审的字集输出比例为空并提示先 prepare；对临时目录里构造的两字（一 pass 一 fail）输出 0.5。

## 6. skill 文档

- [x] 6.1 新建 `.agents/skills/ai-review-glyph-candidates/SKILL.md`：参数（字串／`@文件`）、每批 ≤20 字、步骤（prepare → `read` 审图页逐笔给 JSON → write → summary）、逐笔结论规则（wrong 必带笔号与放大窗里的现象；拿不准 unsure；不猜 ok）、校准门说明。验证：按 skill 对 `那鳞` 走一遍，产出两字的 `ai_prescreen` 与一张汇总表。
- [x] 6.2 `fix-glyph-candidate/SKILL.md` 加一条：AI 预审只写 `ai_prescreen`，不改 `decision`；修字时把同字的 `ai_prescreen.per_stroke` 的 wrong 项当作定位线索之一。验证：文件含该条且与「原则」节「Agent 只回读验收记录」不冲突（人工审阅）。

## 7. 集成验证与校准批次

- [x] 7.1 全套回归：`pnpm run test` 全绿（例外只有 `样本冻结确定`，跑完 `git checkout -- scripts/stroke-junction-validation/samples.json`）、`node scripts/production/check-review-gates.mjs` 无误拦漏检、`node scripts/production/status.mjs --check` 通过。验证：三项命令输出记录在本 change 的 `results.md`。
- [x] 7.2 校准批次：对人工退回过的全部字（`rows[字].v==='needs_review'`，当前 156）按批跑 prepare → 看图 → write，再用 `--calibrate` 出比例与字集；把比例、上限、字集与被 AI 判 pass 的退回字清单写进 `results.md`，并据此标注「pass 是否可展示」。验证：`results.md` 含比例数字、字集文件路径与结论。 结果：校准集实际 112 字（drive-t1-stale 批次后），pass 68／fail 37／unsure 7，比例 0.607 ＞ 0.2 → pass 不展示；112 条人工记录全在旧 rev 上（同 rev 退回 0），比例不代表误判率，见 results.md 7.2 与 calibration-20261128.json。

## 8. 判断对象按产物（2026-11-28 追加，design D8）

- [x] 8.1 新建 `app/lib/ai-prescreen.mjs`（不在算法哈希清单里）：`productSha256(candidate)`＝sha256({glyph, bridges, order, reversed})；`prescreenBinding`／`aiPrescreenVerdict` 改为「revision 相同 → 有效；revision 不同、产物指纹相同 → 有效；否则过期；没有产物指纹的旧记录只认 revision」；`judgmentBinding(candidate, review)` 给人工记录同一口径，旧记录只有 glyph 哈希且中线未变时返回 `'glyph'`。`aiPrescreenVerdict` 从 `review-policy.mjs` 迁出。验证：`ai-prescreen-record.test.mjs`。
- [x] 8.2 写入带产物指纹：`prescreenFromStrokes`（`--write`）加 `product_sha256`；`buildReviewRecord`（`/api/review`）与自动落盘记录加 `product_sha256`。验证：同上（人工字段逐字不变、`accepted()`／`canApprove` 写前写后相同）。
- [x] 8.3 校准与汇总按判断对象算：`calibration()` 只计同候选或图未变的退回，图已变计 `stale`，旧记录中线未变的列 `glyph_same`；`summarize()` 加 `picture`（同一份候选／图未变／图已变／切分是否变过不明），`--summary` 多一列；`--calibrate` 与 `--summary` 的校准行先报判断对象对得上的字数。验证：`ai-prescreen-summary.test.mjs`。
- [x] 8.4 一次性回填：记录还绑在当前候选上（revision 相同）时写入当前候选的产物指纹——AI 记录 154 条、人工记录 3501 条（其余 294 条人工记录不在当前候选上，无从得知当时的切法，不回填）；按 `ctx.write` 格式写。
- [x] 8.5 实证：回填后算法哈希再变一次（`review-policy.mjs` 迁出函数），把校准集全部重建，AI 记录应全部仍有效（图未变），汇总表无「过期」。结果见 `results.md` 8。

## 9. 门看准确率（2026-11-28 追加，design D5 改写）

- [x] 9.1 `humanJudgment(review)`（`app/lib/ai-prescreen.mjs`）：`reviewed_pass`＝人 y；人工写入的 `needs_review`＝人 n；`automatic_pass`、`skipped`、pending、机器复判（带 `rejudged` 或 reason 以「历史复判」起头）都不是人的判断。
- [x] 9.2 `calibration()` 改成四格表：tp／fp／fn／tn，只数判断对象对得上当前候选（D8）且 AI 记录有效的人判；人有判断而 AI 没有效记录计 `unreviewed`，图已变计 `stale`，旧记录只有中线指纹且中线未变的列 `glyph_same`；输出 `precision`＝tp／(tp＋fp)、`miss`＝fp／(fp＋tn)、`outcome`（fail／unsure 里人 y／n 各多少）、`true_pass`／`false_pass` 字清单。
- [x] 9.3 门：`passDisplayable(precision, sample, threshold=0.8, minSample=20)`；`summaryLabel` 标注未展示的原因（未校准／样本 N ＜ 20／准确率 x ＜ 0.8）；`--calibration-threshold` 语义改为准确率下限（默认 0.8），新增 `--min-sample`（默认 20）；校准行按四格表→准确率与门→参考数→没进表的情况来写。
- [x] 9.4 验证：`ai-prescreen-summary.test.mjs`（四格表夹具 11 类记录、门与标注）；`--calibrate` 在真实数据上的输出见 `results.md` 9。
