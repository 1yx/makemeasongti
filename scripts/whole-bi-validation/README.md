# Phase 1.7：必 部件迁移 31 字整字回归

2026-11-16。以“珌”的已验收“必”桥模板为来源，对 31 个固定目标（含“珌”对照）做整字生成、几何检查与异常分流；只写本目录的 `candidates.json`（Git 忽略）与 `report.json`，不修改生产验收记录。

## 输入与复现

- 模板：`data/components/必.json`，来源哈希与 `data/reviewed/珌.json` 绑定；`run.mjs` 启动即校验，模板变化立即报错。
- 目标：`scripts/radical-transfer-validation/inputs.json` 的 31 字（30 个新目标 + “珌”对照）。
- 算法哈希覆盖 `app/production-core.mjs`、`app/bridge-core.mjs`、上游工具适配层及迁移脚本，随 `report.json` 保留。

```bash
node scripts/whole-bi-validation/run.mjs          # 生成 31 字整字候选（只写 candidates.json）
python3 scripts/browser-check.py scripts/whole-bi-validation/geometry.check.js > report.json
node app/production.test.mjs                      # 31 字迁移与“珌”产物回归
```

`run.mjs` 前后快照 `data/reviews|reviewed|bridges`，回归期间生产记录变化即失败；“珌”候选与已验收文件逐项一致，否则报错。

## 整字检查结果（report.json）

31 字中 29 字的“必”部件可完整对应到整字候选的 5 笔原生轮廓（`component.contained`）；“䛑、𩨲”因部件轮廓与相邻部件接触无法独立对应。

| 分流 | 字数 | 说明 |
|---|---:|---|
| accepted_control | 1 | “珌”已验收对照，产物逐项一致 |
| ready_for_human_review | 5 | 䀣、䏟、䖩、咇、𤇩：笔数正确、几何合格，仅余笔画对应不确定，待人工完整播放确认 |
| needs_repair | 25 | 笔数不符、合成差异或碎片；进入修复队列，不因部件候选而视为整字通过 |

整字检查同时落生产队列（`scripts/production/drive.py --batch bi31`）：候选写入 `data/auto/`，可验收字进入审查队列，异常保留原因。修复队列按原因分流：

- `stroke_count_mismatch`（22 字）：桥迁移后整字笔数不等于规范笔数，多为左侧部件与“必”的交叉需多桥同时调整；Phase 2.1 的复杂交叉改进继续以此批为样本。
- `composite_difference`（部分叠加）：1024 合成缺失／溢出超容差，先尝试原生切口恢复，未改善的保留。
- 三个指定异常案例：䎵（`large_anchor_displacement`，部件锚点变形超限）、䛑／𩨲（`component_contour_not_isolated`，部件轮廓与相邻部件相连）。三者均为 needs_repair，路由断言写入 `geometry.check.js` 回归，不允许静默通过。

## 边界

- 本报告是整字检查与分流记录，不是人工验收；5 个可审字仍需用户完整播放确认。
- “必”模板迁移只保证部件内五笔的桥关系；整字顺序、其余部件的拆分由通用流程生成，逐字规范序列仍以 TSV／字库为准。
- `candidates.json` 体积大且可重建，Git 忽略；`report.json` 保留快照。
