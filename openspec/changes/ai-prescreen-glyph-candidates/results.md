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

## 8. 判断对象按产物（2026-11-28 追加，design D8）

用户看完 7.2 后问起 D5 的口径，定下：一条判断说的是判字时看到的那张图（glyph＋bridges＋order＋reversed），不是候选的 revision。落地与实证：

| 项 | 结果 |
|---|---|
| 有效性规则 | `app/lib/ai-prescreen.mjs`（不在算法哈希清单里）：revision 相同 → 有效；revision 不同、`product_sha256` 相同 → 有效（汇总表「图未变」）；产物不同 → 过期。没有产物指纹的旧记录只认 revision |
| 写入 | `--write` 的 AI 记录、`/api/review` 与自动落盘写的人工记录都带 `product_sha256`；验收仍按 revision 绑定 |
| 回填 | 记录还绑在当前候选上时写入产物指纹：AI 记录 154 条、人工记录 3501 条；其余 294 条人工记录不在当前候选上（当时的切法无从得知），不回填 |
| 校准口径 | 只计说的还是当前候选的退回；图已变不计，旧记录只有中线指纹、中线未变的单列「待确认」 |
| 回归 | `ai-prescreen-record.test.mjs` 5 项、`ai-prescreen-summary.test.mjs` 3 项全过；`pnpm run test` 115 项里只剩 `stroke-junction-validation` 的两个旧抖动（依赖实时人工数据，单跑第二次即过）；gates 5/5；索引 consistent |

**实证**：`aiPrescreenVerdict` 从 `review-policy.mjs`（在算法哈希里）迁出，算法哈希又变了一次（6cf22bc6 → d08aaf1d），校准集 112 字连同 厦 鎏 获 全部重建。

- 重建前刚做过一次同样的全量重建（7.2 第 5 条），那次按 revision 判，112 条记录全部过期，全靠手工快照改绑才救回；这次按产物判，**105 条直接仍有效（「图未变」），过期的只有 炘 郓 馉 3 条**——它们的重建产物在两次之间来回变（见下），且变回的正是最初审过的那张图（产物指纹相同），已沿用原结论重新绑上。最终：pass 67、fail 34、unsure 7、未审 4（换 绑 钨 饿：用户当天在修这几字，`/api/review` 写入时记录正处在旧的 revision 规则下被丢掉）、过期 0。
- 校准行现在的说法：`人工退回过 106 字，其中说的还是当前候选的 0 字（同候选 0、图未变 0；机器复判 0），图已变 89、仅中线未变待确认 17：𫗴 冱 剡 咇 汔 浣 淠 滂 滏 演 炘 焓 瞪 颇 馈 馌 馏`——即：现有的 106 条退回记录里，没有一条能确定说的是眼前这张图；17 条中线没变、切法不明，等人复看一次 y／n（新记录会带上产物指纹）就能成为可用的标签；89 条图已变。比例因此是「未校准」，pass 不展示。
- 今天人给过的同产物标签只有一条：那（用户 16:30 在当前 rev 上验收，AI 判 pass）——已验收的字不在校准集里，但按 2×2 它是第一条 TP。

**知悉：重复重建不稳定**。炘 郓 馉 在连续三次重建里产物为 A→B→A：`/api/generate` 按已存候选的 `deep_recovery`／`reasons`／是否 confirmed 退回决定这次走默认还是深度路径，上一次的结果决定这一次的路径。按产物判之后这类摆动只影响真变了的那几条记录，不再殃及全部；机制本身记在 `SCRIPT-ISSUES.md`。

## 9. 门看准确率（2026-11-28 追加，design D5 改写）

用户看过第 8 节后定了口径：门回答的是「看到 AI 判 pass 能不能信」，所以看**准确率**＝（AI 判 pass 且人验收）／（AI 判 pass 且人有判断），不看漏检率。下限 0.8、最小样本 20（`--calibration-threshold`／`--min-sample`）。

真实数据上的 `--calibrate`（17:5x，用户当天仍在页面上验收）：

| | 人 y | 人 n |
|---|---|---|
| AI pass | **4**（副 馏 鳞 那） | 0 |
| AI fail／unsure | 1（unsure） | 0 |

- 人与 AI 看同一张图的判断 375 条，但 370 条是人 y 而 AI 没审过的字（当天验收的字大多没走过预审）；四格表里只有 5 条。
- 准确率 4／4＝1.000，样本 4 ＜ 20 → **pass 不展示（样本 4 ＜ 20）**；漏检率没有样本（人 n 且 AI 有记录的 0 条）。
- 对不上的：图已变 12；仅中线未变待确认 10（𫗴 人 冯 咇 妈 沃 燃 版 码 馌）。

对比旧口径（7.2）：那时是「112 条退回里 AI 放行 68 条，比例 0.607」，既没有 y 的功劳，也无法区分「放太松」和「图已变」。现在的四格表一眼看得出：AI 的 pass 目前没放过一个坏字，但样本远不够，门按规矩关着。要让门有足够样本，最直接的办法是对准备验收的字先跑一遍预审再按 y——每按一次 y 就是一条样本。
