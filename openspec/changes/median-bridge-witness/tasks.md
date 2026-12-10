# Tasks

## 1. 模块：剖面与见证

- [x] 1.1 `outline-median.mjs` 的 `measureWithGate`／`outlineMedianForStroke` 在 `{line, reason}` 之外返回 `profile`（每条腿的 from／to／交界位置、有效测站 `{p, w, outer, inner}`、`caps` 的范围），随同一缓存键缓存；验证：单测对 绿 第 6 笔按笔名「横」量，剖面只有一条腿、约 44–53% 的测站下侧半宽为 23–37、其余两侧 15–16；同参两次调用的结果 JSON 逐字节相同
- [x] 1.2 新增并导出 `regionBulgeWitness(profile, feature)`：去掉端帽范围内与腿交界两侧各一个笔宽的测站；直线腿以全腿有效测站宽度的中位数、曲线腿以前后各 10% 腿长的运行中位为应有宽度；单侧半宽 > 1.6 倍且在腿结束前回落到 1.3 倍以内报鼓包，返回腿、位置、侧、半宽、笔身宽度与面积；常量集中文件头；验证：`region-bulge-witness.test.mjs` 里 绿 第 6 笔恰一条鼓包（腿 1、约 49%、下侧、半宽 35、笔身 16），第 5 笔与收尖的撇不报，右端衬线三角不报
- [x] 1.3 折笔与短腿：撇折（练 2）、横折钩（练 5）、竖弯钩在腿交界与切角处不报；在夹具轮廓上贴一块人工鼓包时照报；有效测站不足的短腿跳过并记明；验证：单测覆盖三类折笔的交界不报与人工鼓包照报
- [x] 1.4 绿 当前候选入夹具（照 `lin-9cde-candidate-*.json` 带哈希命名）；验证：夹具加载测试通过，其 `status` 仍为 `machine_pass`、桥为 O–B 与 B–F 两条

## 2. 生成接入与校准（先全部软档）

- [x] 2.1 `generate.mjs` 的 `outlineMedianPass` 对每笔调用见证并写候选字段 `stroke_witness[k]`（有鼓包为清单、无鼓包为空清单、算不出中线记证据不足），`OUTLINE_MEDIANS=off` 时不写；验证：生成 绿 的候选第 6 笔一条鼓包、其余空清单；开关关闭时字段为空（单测）
- [x] 2.2 校准脚本（扩 `scripts/production/check-stroke-geometry.mjs` 或新脚本）：对 303 字抽样统计折笔腿命中、无 profile 比例，对 `data/reviews` 里带 `median_refresh` 的字统计单腿命中；验证：报告落盘，折笔阈值与排除区宽度按报告定并更新 1.2 的常量，273 字单腿命中为 0
- [x] 2.3 把 2.2 的数字（折笔命中数、无 profile 比例、采用的阈值）记入 `results.md`；验证：results 第 2 节有这三个数

## 3. 判定改造

- [x] 3.1 `stroke-review.mjs` 删去 `uncovered`／`limit`／`requires_review` 里的 `exceeds`，只按参考形状给可疑笔；`acceptance-judgment.mjs` 删 `tau`／`exceeds` 与返回里的 `uncovered`／`limit`，`BLOCKING` 加 `region_bulge`，单腿笔名的命中进阻断、折笔腿的命中进 `suspect_strokes`，命中写 `stroke_checks`（规则「区域鼓包」，说明含腿、位置、侧、半宽、笔身宽度），无 profile 的笔 `missing.push('witness')`；验证：`acceptance-judgment.test.mjs` 里 绿 判 `needs_review`、`blocking` 含 `region_bulge`；剖面干净而 uncovered > 12500 的合成用例 `machine_pass`；只有折笔腿命中的用例进 suspect、无阻断、软标记含 `stroke_playback_review`
- [x] 3.2 `acceptance-with-prior.mjs`、`review-policy.mjs`、`stroke-prior.mjs`、`crossing-bands.mjs` 里读 `uncovered`／`limit` 的地方同步；`candidates.mjs` 的 `invalidAutomatic` 改为 reasons 含 `region_bulge` 时不认未确认的自动落盘；验证：`acceptance-with-prior`、`conventions`、`ren-shoulder-acceptance` 测试按新判据改并通过
- [x] 3.3 `app/server/measure.mjs` 的 `measurementDiff` 删去 `> 10000`／`> 12500` 两项，`index.mjs` 的相关入参同步；验证：`production-api`、`batch-shard` 测试更新并通过
- [x] 3.4 `scripts/production/refresh-accepted-medians.mjs` 删播放覆盖门禁与 `--allow-playback-over`，报告加每字鼓包列（只报告、不据此保留）；验证：对 273 字预演，0 字因播放覆盖保留，报告含鼓包数
- [x] 3.5 逐个处理其余引用：`rejudge.mjs`、`check-review-gates.mjs`、`stroke-junction-validation/lib.mjs` 与 `validate.mjs`、`freeze-miscut-samples.mjs`、`verify-batch.mjs`、`manual-table.mjs`、`coverage-report.mjs`、`select-batch.mjs`、`shard-queue.mjs`、`check-stroke-geometry.mjs`、`candidate-inspection/lib.mjs`、`charlist-flags.mjs`、`simulate-semantic.mjs`；验证：`rejudge` 测试更新并通过；`rg -n 'uncovered|\.limit\b' app scripts --glob '!**/*.json'` 只剩诊断量 `median_uncovered_px` 与注释
- [x] 3.6 历史复判：`rejudge` 预演 → 核对 → 应用 → 重建状态索引；验证：预演报告里自动落盘未确认记录的降级数与 2.2 的抽样一致量级；抽 10 个人工验收字核对 `data/reviews` 哈希未变；`node scripts/production/status.mjs` 无错
- [x] 3.8 横收笔的鳞不报（design D10）：直线腿的应有半宽按笔身站取、横腿两端贴着端点的上侧加宽进端点留边、残留的 region_bulge 不自带阻断；验证：刷新过的 273 字单腿鼓包 0，抽样 64 → 33 处（不再报的都在腿的两头三成以内），复判 `--dry-run` 改写 0 条，误报时应用的 14 条已回滚，`region-bulge-witness.test.mjs` 10/10
- [ ] 3.7 `pnpm test` 与 `pnpm test:templates` 全绿；验证：两套命令退出码 0

## 4. 页面

- [x] 4.1 `app/web/src/shared.ts`：`labels` 加 `region_bulge`（区域鼓包（中线解释不了的墨））与 `median_undercovered`（中线覆盖不足）；`automatic_review` 类型删 `uncovered`／`limit`、加 `stroke_witness`；验证：`pnpm -C app/web build` 通过
- [x] 4.2 `ReviewPage.tsx` 的 `approvalReason`：`requires_review` 分支渲染全部 `stroke_checks` 的规则与说明，删去「加粗中线未覆盖 N 像素（上限 M）」；验证：无头浏览器打开 绿 的审查页，状态行以「需要修复」开头、原因含「区域鼓包（中线解释不了的墨）」、「验收通过」禁用、说明含「第 6 笔」「下侧半宽 35」「笔身 16」；缭 的说明不再出现裸码 `median_undercovered`
- [x] 4.3 `StrokePlayer.tsx` 的加粗层改为逐笔宽度带（测站 `outer` 点顺序接 `inner` 点逆序成多边形，半透明），带外的墨保持原色，复选框文案改；验证：无头浏览器截图 绿，第 6 笔的带在下侧三角处露出原色，第 5 笔的带贴着笔身
- [x] 4.4 `dist` 重建并入库；验证：构建产物提交，刷新页面可用

## 5. 文档与记录

- [x] 5.1 README 的质量规则（门禁的问法从「带盖住多少墨」改为「中线能否解释自己那笔的区域」）、`SCRIPT-ISSUES.md` 条目、修字／读字技能速查里的门禁行与页面文案；验证：技能速查里写的命令按原文可运行
- [x] 5.2 `results.md`：测试计数（`pnpm test`、`test:templates`）、校准数字的引用、复判报告位置、回滚方法；验证：results 各节齐
