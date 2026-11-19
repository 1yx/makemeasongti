# Phase 1.7：必 部件迁移 31 字整字回归

2026-11-19 复跑（生成算法基于 `1cfcdc6`）。以“珌”的已验收“必”桥模板为来源，对 31 个固定目标（含“珌”对照）做整字生成、几何检查与异常分流；只写本目录的 `candidates.json`（Git 忽略）与 `report.json`，不修改生产验收记录。

## 输入与复现

- 模板：`data/components/必.json`，来源哈希与 `data/reviewed/珌.json` 绑定；`run.mjs` 启动即校验，模板变化立即报错。
- 目标：`scripts/radical-transfer-validation/inputs.json` 的 31 字（30 个新目标 + “珌”对照）。
- 算法哈希直接复用 `app/server/context.mjs` 的生产定义，覆盖全部 `bridges/` 模块、共用几何与验收策略等依赖，随 `report.json` 保留。

```bash
node scripts/archive/whole-bi-validation/run.mjs          # 生成 31 字整字候选（只写 candidates.json）
node scripts/browser-check.mjs scripts/archive/whole-bi-validation/geometry.check.js > /tmp/whole-bi-report.json
# 上条成功后再覆盖报告，避免失败时清空已有报告
node -e 'const fs=require("node:fs"); const report=JSON.parse(fs.readFileSync("/tmp/whole-bi-report.json","utf8")); fs.writeFileSync("scripts/archive/whole-bi-validation/report.json",JSON.stringify(report,null,2)+"\n")'
node app/lib/production.test.mjs                  # 31 字迁移与“珌”产物回归
```

`run.mjs` 前后快照 `data/reviews|reviewed|bridges`，回归期间生产记录变化即失败；“珌”候选与已验收文件逐项一致，否则报错。

## 整字检查结果（report.json）

使用当前生产的 3 像素容差。31 字中 27 字的“必”部件可完整对应到整字候选的 5 笔原生轮廓（`component.contained`）；“䛑、𩨲”因部件轮廓接触无法独立对应，“䀣、䖩”经新增斜桥清理后不再与迁移模板逐笔一致，必须重新核对，不能沿用旧报告的模板对应结论。这不直接证明新轮廓错误。

| 分流 | 字数 | 说明 |
|---|---:|---|
| accepted_control | 1 | “珌”已验收对照，产物逐项一致 |
| ready_for_human_review | 4 | 䏟、咇、怭、𤇩：笔数正确、几何合格且模板顺序／方向一致；咇无机器告警，其余仅对应不确定；人工完整播放尚未确认 |
| needs_repair | 26 | 笔数不符、合成差异、碎片或模板重新核对；不因部件候选而视为整字通过 |

旧轮整字检查已落生产队列。本次是隔离复跑，不写 `data/auto/` 或审查记录，不能将报告的额外分流当作生产已保存状态。当前统一服务使用 `node app/server/index.mjs`（默认 4410），回归组为 `/?batch=bi31`；需要刷新生产候选时使用现有 `drive.mjs --chars` 传入目标字串。修复队列按原因分流：

- `stroke_count_mismatch`（22 字）：桥迁移后整字笔数不等于规范笔数，多为左侧部件与“必”的交叉需多桥同时调整；Phase 2.1 的复杂交叉改进继续以此批为样本。
- `composite_difference`（部分叠加）：1024 合成缺失／溢出超容差，先尝试原生切口恢复，未改善的保留。
- `component_revalidation_required`（䀣、䖩）：总笔数和几何虽通过，模板轮廓对应已变化；本报告保守分流，需重新确认逐笔形状、顺序与方向。通用生产验收策略不因本次回归修改。
- 三个指定异常案例：䎵（`large_anchor_displacement`，部件锚点变形超限）、䛑／𩨲（`component_contour_not_isolated`，部件轮廓与相邻部件相连）。三者均为 needs_repair，路由断言写入 `geometry.check.js` 回归，不允许静默通过。

## 边界

- 本报告是整字检查与分流记录，不是人工验收；4 个可审字仍需用户完整播放确认。
- “必”模板迁移只保证部件内五笔的桥关系；整字顺序、其余部件的拆分由通用流程生成，逐字规范序列仍以 TSV／字库为准。
- `candidates.json` 体积大且可重建，Git 忽略；`report.json` 保留快照。
