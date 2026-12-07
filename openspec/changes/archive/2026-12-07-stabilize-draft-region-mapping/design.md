# 草稿区域与方向往返一致

## Context

遣的候选按槽位保存方向；draft.mjs 以其为基准时直接把方向交给按区域读取的 bridgeState。屑的区域索引也曾在仅改笔序或中线时互换。 复现入口见 SCRIPT-ISSUES.md 的 B20261203 批次。

## Goals / Non-Goals

每一笔首末点与预览一致，仅显式翻转的笔改变方向。各区域身份稳定，中线覆盖仍属于所选轮廓，预览不落盘。沿用现有草稿格式与 regen.mjs 的重试和来源选择。

## Decisions

1. 分别在候选和草稿入口标明方向索引语义，通过 order 的置换逐区转换；已保存的区域标志直接使用。
2. 在固定桥集下按轮廓核对区域身份，保持提取与排序分离；桥集改变时重新建立映射，遇到歧义提示重新选择区域。

## Risks / Trade-offs

以非恒等置换、旧草稿、仅预览三种输入测试方向转换；用 decode-editor.mjs 和 render.mjs 回读遣、屑。 逐笔比较修前与修后结果，记录已验收字的误报或方向变化。

## Verification

以 SCRIPT-ISSUES.md 的 34 字为共同回放字表，在隔离 DATA_DIR 记录本提案涉及的错笔、同部件对照与其余字的变化。默认生成移除目标字草稿、缓存候选及同字模板。咸、摊、屑的最新草稿仍待人工确认，仅以已确认的局部关系作断言。

## 实现记录（2026-12-03）

**诊断修正。** 扫描 `data/auto` 全部 7600+ 候选：`reversed` 一律按区域存（与产物中线方向一致率 100%，仅 13 字因模板改写中线无法判定），`order` 一律按槽位存（`order[槽位]＝区号`，`generate.mjs`、`index.mjs`、`bridgeState` 同此）。提案里「遣的候选按槽位保存方向」不成立：draft.mjs 预览方向错，是把 `--reversed` 按笔给而它按区域读。同一组桥下 `extract` 的区域编号稳定（桥序反转亦然）；编号只在桥集变化时重排，此时按索引沿用旧笔序会错位，页面则干脆丢掉笔序（删桥／加桥／合并都送 `order: undefined`）。

**做法。** `app/server/region-identity.mjs`：`matchRegions` 先按轮廓键精确匹配，再对剩下的按质心、包围盒、段数近似匹配（容差 3 单位，两方唯一才成立），返回 旧区→新区 映射与 dropped／fresh；`carryCorrespondence` 把上一状态的 order／reversed 带到新切分：未变区域保留槽位与方向，新区域先用默认对应的槽位，没有默认（笔数不符）或槽位被占时按剩余槽位补；区域变少时保留的旧槽位按先后改排成 0…k-1。`bridgeState(input, saved, points, previous)` 在桥集变化且 saved 没带有效笔序／方向时走这条路，结果带 `remap`（kept／auto／dropped）；`/api/edit` 把改桥前状态作 `previous` 传入，页面不需要改请求；`bridgeWrite` 的中线覆盖按 `remap.map` 跟区域走。`draft.mjs` 头注释与预览写明「--order 按笔、--reversed 按区域、--flip 按笔号」，改桥不带笔序／方向时自动带过并打印保留／默认对应清单。

**为什么不放进 `app/lib/bridges`。** 那里的文件计入算法哈希，会触发全部未验收候选重建；本提案只涉及编辑态与草稿读写，放在 `app/server` 下，算法哈希保持 `4b1c7da09e3155bc`。

**验证。** `app/test/region-identity.test.mjs` 6 条（夹具 `fixtures/region-identity.json` 冻结 遣 候选、屑 草稿与字形输入）；34 字回放（12 草稿基准＋22 候选基准）逐笔方向与产物不一致 0；pnpm test 173/173；gates 5/5。手动：`draft.mjs 遣 --flip 3` 与 `--reversed 1,1,1,1,0,…` 等效；`draft.mjs 屑 --remove 短角刀 --add 长角刀` 9 区保留、横折按默认对应回第 1 笔。
