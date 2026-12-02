## 1. 冻结对照集

- [x] 1.1 读清 geometry.js 的 rasterize／measure 规则（填充规则、alpha 判定、逐笔合成、碎片口径），写成实现说明。
- [x] 1.2 用 Playwright 对样本字（88 字快照取 24 字＋炘 郓 馉 诿 僎 伭 十）冻结 1024 位图（packed bitset）与指标到 app/test/fixtures/raster-samples/，记录版本与哈希。

## 2. 实现与标定

- [x] 2.1 新增 scripts/technical-validation/raster-node.mjs：scanline 多边形填充（像素中心采样、同填充规则与阈值）、逐笔指标与整字 missing／overflow／fragmented／empty／median_points_outside，按路径哈希缓存。
- [ ] 2.2 （进行中：18 字 missing／overflow 差 17 字 ≤3、馉 4；位图差异全在抗锯齿边像素）标定测试：逐字比位图与指标，差异按位置（边／角／细笔画）分类，修正到 missing／overflow 差 ≤3 px 且判定相同；残余差异写进 SCRIPT-ISSUES。

## 3. 接入与回填

- [ ] 3.1 服务端新增 /api/measure（或 /api/check 的服务端自测分支），候选记 measurement_source；drive／prepare 无浏览器时走节点测量完成生成→量→修→再量。
- [ ] 3.2 验证「升级链闭环」与「回退」场景：隔离数据副本跑生产入口集成测试（无 Playwright），读回指标与 measurement_source；check-review-gates、现有回归不劣化。
- [ ] 3.3 在 SCRIPT-ISSUES.md 新增条目：实现位置、标定结果（逐字差异表）、残余差异与回退策略。
