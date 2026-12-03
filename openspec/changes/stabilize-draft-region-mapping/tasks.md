# 草稿区域与方向往返一致

## 1. 冻结与复现

- [x] 1.1 以 SCRIPT-ISSUES.md 的 34 字为共同回放字表，在隔离 DATA_DIR 记录本提案涉及的错笔、同部件对照与其余字的变化。默认生成移除目标字草稿、缓存候选及同字模板。咸、摊、屑的最新草稿仍待人工确认，仅以已确认的局部关系作断言。（做法：`data/tmp/replay-draft-states-34.mjs`——12 字草稿基准、22 字候选基准，`bridgeState` 逐笔方向与落盘产物对照，不一致 0；本提案不改生成算法，算法哈希仍为 4b1c7da09e3155bc，默认路径无重建；夹具 `app/test/fixtures/region-identity.json` 冻结 遣 候选与 屑 草稿。）
- [x] 1.2 为「遣从无草稿候选预览并保存后重建」和「屑在同一组桥上改变 order 或 median_overrides」建立失败对照，保存修前的逐笔输出。（修前实测：候选 `reversed` 按区域存、`order` 按槽位存，扫描 7600+ 候选与产物方向一致；draft.mjs 预览方向错是我把 `--reversed` 按笔给、而它按区域读；同一组桥下区域编号稳定，编号变化只在桥集变化时发生，而此时旧笔序按索引沿用会错位。修前逐笔输出即夹具里的 medians。）

## 2. 实现

- [x] 2.1 分别在候选和草稿入口标明方向索引语义，通过 order 的置换逐区转换；已保存的区域标志直接使用。（`app/server/region-identity.mjs`：`matchRegions` 按轮廓键精确匹配＋质心／包围盒近似匹配，两方唯一才成立；`carryCorrespondence` 把上一状态的 order（按槽位）／reversed（按区域）带到新切分，新区域先用默认对应、再按剩余槽位补，区域变少时旧槽位按先后改排。`bridgeState(input, saved, points, previous)`：桥集变了而 saved 没带有效笔序／方向时走这条；结果带 `remap`。`bridgeWrite` 的中线覆盖按 `remap.map` 跟区域走。`draft.mjs`：头注释与预览写明索引语义，新增 `--flip 笔号`，改桥不带 `--order／--reversed` 时自动带过。）
- [x] 2.2 在固定桥集下按轮廓核对区域身份，保持提取与排序分离；桥集改变时重新建立映射，遇到歧义提示重新选择区域。（`/api/edit` 把改桥前状态作 `previous` 传入；页面删桥／加桥／合并／投影仍不带 order／reversed，服务端按区域身份带过；修桥页状态栏列出按默认对应的区域请复核（`BridgeEditor.tsx`）。）

## 3. 验收

- [x] 3.1 以非恒等置换、旧草稿、仅预览三种输入测试方向转换；用 decode-editor.mjs 和 render.mjs 回读遣、屑。（`app/test/region-identity.test.mjs` 6 条：matchRegions 四种情形、carryCorrespondence 三种情形、遣 候选基准预览→保存→重建逐笔一致且只翻显式笔、屑 同桥改 order／median_overrides 区域稳定且覆盖跟轮廓走且预览不落盘、屑 换角刀 9 保留／1 默认、隔离服务 删桥后保留相对次序与方向。）
- [x] 3.2 逐笔比较修前与修后结果，记录已验收字的误报或方向变化。 运行 pnpm test 与 node scripts/production/check-review-gates.mjs，记录基线差异。（34 字回放不一致 0；pnpm test 173/173；gates 5/5；算法哈希不变。）
