# Results（ai-prescreen-glyph-candidates）

## 7.1 全套回归（2026-11-28）

| 命令 | 结果 |
|---|---|
| `pnpm run test` | 113 项，112 通过；唯一失败 `样本冻结确定`（已知例外，跑完已 `git checkout -- scripts/stroke-junction-validation/samples.json`）。本 change 新增 6 个测试文件（charlist-args 5、render-palette 4、review-windows 3、review-page 1、ai-prescreen-record 5、ai-prescreen-summary 3）全部通过 |
| `node scripts/production/check-review-gates.mjs` | 5/5 通过，无误拦／漏检 |
| `node scripts/production/status.mjs --check` | consistent（`mismatched:0`）。中途出现过 1 处不一致：并发重建改了候选而索引未更新，重建索引后消失——`ai` 字段本身与文件一致 |

`review-windows.test.mjs` 的 鳞 用例改读冻结候选 `app/test/fixtures/lin-9cde-candidate-0589d4fc.json`：落盘候选会随重建变化，生成失败时没有中线，标题退化成「桥 N 条」。

## 7.2 校准批次（2026-11-28）

阻断已解除（`buildFoldPie` WIP 完成），按 skill 分 7 批跑完：每批 `--prepare --limit 16` → `read` 逐张看审图页 → `--write`，共写入 112 字、拒写 0 字。

**校准集是 112，不是 156。** 156 是本 change 立项时 `data/auto-status.json` 里的 needs_review 数；期间 `drive-t1-stale` 批次（commit `93804967`，2026-11-28 10:32）按新算法重建了一级字表的过期字，原 156 字里 44 个重建后 machine_pass、读回时自动落成 `automatic_pass`（不是人验收的），`data/reviews` 里 `decision==='needs_review'` 现为 112。`--calibrate` 以 `data/reviews` 为准。

| 项 | 值 |
|---|---|
| 字集 | 112 字，清单与逐字结论：`openspec/changes/ai-prescreen-glyph-candidates/calibration-20261128.json`（`set`、`verdict`、`passed`／`fail`／`unsure` 含人工退回原因与新旧 revision） |
| AI 已审 | 112／112，过期 0、未审 0 |
| AI 判定 | pass 68、fail 37、unsure 7 |
| fail（37） | 剐 剜 换 撅 淠 渭 滏 演 濞 焓 犒 狨 瞪 稷 绑 缒 缘 胪 蜩 辄 邴 颇 饳 饽 饿 馃 馆 馈 馊 馌 馑 馔 𫗴 馕 骊 鳢 鸻 |
| unsure（7） | 冱 汔 潟 炳 瑕 腹 馍 |
| 比例 | 68／112＝**0.607**（阈值 0.2）→ **pass 不展示**（汇总表标「pass（未展示：校准未达标）」） |

**这个 0.607 不是误判率。** 112 条人工记录全部绑在旧候选上（人工记录 `revision` ≠ 当前候选 `revision`，同 rev 退回数＝0）：

| 被判 pass 的退回字 | 字数 | 字 |
|---|---|---|
| 历史复判 | 57 | 凋 剡 劾 咂 咤 哐 唣 圪 圬 圳 坂 坞 坨 坫 垆 垌 垣 垸 埗 埘 埚 嵊 恹 惆 惘 掾 浣 淯 溟 滂 瀣 炘 獯 玑 玓 玟 珀 琮 璐 眩 祇 蝎 褴 踽 蹑 邢 邵 郓 钏 钨 钷 镔 顼 颌 飒 饷 骈 |
| 人工审查 | 9 | 副 咇 竭 那 馇 馉 馏 馓 鳞 |
| 用户确认 | 2 | 馄 馐 |

- 57 字是 11-24 的「历史复判」（判据 2026-11-25.2，机器按旧算法标的「可疑笔号」「加粗中线未覆盖」），人从没在当前 rev 上看过它们；旧算法的可疑点在新候选上已不存在。
- 11 字有人写的原因（副 田部、竭 日部、馏 第 4／7 笔桥、那 第 3／4 笔桥、馄 馐 右侧部件、鳞 第 16 笔中线……），也都针对旧 rev；当前 rev 是之后重建的。复核过 那（3×4 已是四点交叉格）、馏（4–7 接缝）、竭（日 的两横两端都接竖）：按规则都是 ok，但「人是否认可」只有人在当前 rev 上按 y／n 才算数。
- 按同 rev 退回算，校准集为空 → 比例未定义 → pass 仍不展示。两种算法结论一致：**当前 pass 不能当「可优先人工复看」展示**。

**结论与待定**

1. 「pass 是否可展示」：否。上线以来还没有任何一次人工判定落在当前候选上，校准门没有可用样本。
2. D5 的口径需要改（待用户定）：校准集只计 `review.revision === candidate.revision`（且 `glyph_sha256` 相同）的退回，并把「全部退回／同 rev 退回」两个数都打出来；否则每次算法更新后比例都会虚高。
3. 要得到真实校准数据，需要人在当前 rev 上复看这 68 个 AI 判 pass 的字（尤其上面 11 个有明确原因的）和一部分 fail：每次 y／n 都产生一条同 rev 记录。在此之前 fail／unsure 可以照常用来排序复看，pass 只作参考。
4. 使用注意：`--summary` 不带字表只打印校准行；看校准集的汇总表要把字表传进去（校准集字串见 calibration JSON 的 `set`）。
5. **算法哈希变更后的记录（同日追加）**：修零长桥（`da88efc1`）后 `algorithm_hash` 变了，112 字全部重建。变更前存产物哈希快照（`data/tmp/ai-prescreen-product-snapshot-20261128.json`），重建后 109 字产物逐字节不变、`ai_prescreen.revision` 改绑新值；炘 郓 馉 重建产物有变（重建路径依赖上一次候选的结果），按新产物重审，结论不变。校准数字仍是 68／37／7、0.607，过期 0。这也说明记录绑 `revision`（含算法哈希）偏严：产物没变也会过期——与 D5「判断对象按 revision 还是按产物」是同一个问题，待一并定。
