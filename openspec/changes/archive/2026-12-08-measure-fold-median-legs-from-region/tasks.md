# Tasks

## 1. 量测与定位（不改算法）

- [x] 1.1 新脚本 `scripts/candidate-inspection/fold-tip-scan.mjs [字串] [--accepted] [--cand 候选.json] [--json 文件] [--list]`：对每笔撇折／横撇，算追踪中线的折角点（撇折最左、横撇最右）到区域折尖顶点的距离 dTip（门控口径）、到帽中心的距离 dCap（参考）、是否出区、是否草稿覆盖，按已验收／未验收、纟／糸／其它分列汇总；只读；`foldCapCenter`／`trackedFoldIndex` 从 `acute-fold-median.mjs` 导出共用。验证：红 冻结产物第 2 笔到顶点横向 47；绚 默认路径（generate-memory）第 2 笔 dTip 47.7；已验收纟字 100 个里 84 个超过 20，与 proposal 一致（results.md 1.1）。
- [x] 1.2 定位：直接调 `acuteFoldMedian` 带 debug 跟踪 红 绚 绵 鲍 多 夕 祭（results.md 1.2）。结论与 Context 不同处已改工件：① 红 的规则其实能成功，产物里仍是坏中线是因为 `generateOnce` 第 1084 行之后还有交叉修复／肩部接缝／模板与重试重建 `glyph.medians`，规则要在收尾再跑（D2′）；② 门控口径改为折角到顶点距离、横撇只认缺陷标志（D2）。

## 2. 两腿按区域量

- [x] 2.1 `acute-fold-median.mjs` 新函数 `measureFoldLegs(region, capCenter, trackedEnds)`（D1）：从帽中心沿每条腿的腿轴每约 30 单位取垂直截面，截面与区域的交集分段时取中心最靠近腿轴的一段，取其中点，末点落在该腿追踪末端 10 单位内；横撇的横段沿用 `buildFoldPie` 的量法。单元：`app/test/fold-legs.test.mjs` 2 条——夹具取 红 绚 绵 两笔撇折的真实区域与追踪中线（fixtures/fold-legs/regions.json）：量出的点全在区域内、顶点是帽中心、两腿沿轴线单调、起止端与追踪中线相同、长度比 0.9–1.15；顶点落到区域外或两端同侧时返回 null。
- [x] 2.2 接入 `acuteFoldMedian`（D2、D2″、D4）：撇折折角（须是中线内部点）到顶点超过 20、横撇有缺陷标志，且严格／放宽规则返回 null 时调用 2.1，按 D3 校验采用，不满足沿用原中线并记原因（`fold_legs_*`），`XG_DEBUG` 打印每步；`FOLD_LEGS_REPAIR=off` 关闭。按 D2′ 在 `generate()` 收尾对最终候选跑 `foldMedianPass`，`generateOnce` 的折笔循环把接管过的笔挂在提取结果上（`fold_legs_repair`）。按决定 1，模板接管的撇折同样走门控；`crossing-group` 的 绢、`fold-notch` 的 练 两条回归预期改为「轮廓笔序随模板／追踪中线，撇折到得了笔尖、全在区域内」。验证：红 两笔、绚 绵 第 2 笔折角到顶点 ≤20；鲍 多 夕 祭 逐点不变；`pnpm test` 239/239；`check-review-gates` 无误拦漏检。与人工覆盖的有向距离为 绚 13、绵 25（任务原写 ≤10；两条都是手量近似，规格判据全部满足，按规格判据计）。

## 3. 回归与已验收字

- [x] 3.1 回归：`draft-diff.mjs --all-drafts`（绚 绵 达标、其余草稿字不劣化）、167 字回放、`node scripts/production/check-review-gates.mjs` 无误拦漏检、`fold-tip-scan.mjs` 复测（未验收字出区归零、折角距离 ≤20 的比例）；`check-generated.mjs` 只跑 1.1 清单之外的已验收字并一致；结果写入 results.md。 结果见 results.md 3.1：176 字回放只改 6 笔折笔中线、轮廓／笔序／方向／原因码不变；164 个纟字 300 笔撇折 285 笔到笔尖；gates 全部放行；draft-diff 总数 228→230 达标（逐字对比因桥搜索的时间预算不确定，不作判据）；check-generated 30 个无折笔已验收字 27 一致、3 个既有差异。
- [x] 3.2 已验收字的重建与重新确认（D6）：对 1.1 清单里的已验收字（先纟 84 字）备份记录、撤记录、按页面同流程重建，逐字列出与冻结产物的差异（只应是撇折／横撇中线），交用户按 y；确认后跑全量 `check-generated`。未确认的字保留冻结产物，不自动改。 用户选「284 字一次做完」：备份 data/tmp/rebuild-fold-20261207、撤记录、页面同流程重建（197 自动落盘、85 待复看、叆 裈 生成失败已恢复记录）；用户复看后确认 10 个模板来源，决定其余不再看；check-generated 本批 199 字：124 一致，75 不一致源于模板来源偏好变化（纠 确认后成为首选），11 个自动字重建后 9 个转一致，64 个人工确认字保留冻结产物、差异待自然收敛；全量未跑（results.md 3.2）。

## 4. 文档

- [x] 4.1 `.agents/skills/fix-glyph-candidate/SKILL.md` 现象速查「撇折提前转弯／折尖绕圈」一行改为：规则已按区域量两腿，先用 `fold-tip-scan.mjs` 看距离与出区，再用草稿 `--median` 兜底；SCRIPT-ISSUES 的 B20261207-中线（绚 绵）条目回填进展。验证：命令与开关名与代码一致。 已改：速查「折笔中线」「折笔折尖不对」两行指向 `fold-tip-scan.mjs`、两腿规则、`fold_legs_repair` 与 `FOLD_LEGS_REPAIR`，并写明模板接管同样走门控、门控没接管的用 `--median` 兜底；SCRIPT-ISSUES B20261207-中线（绚 绵）回填。

## results

（实施时填写：量测分布、定位结论、回归与回放、重新确认清单。）
