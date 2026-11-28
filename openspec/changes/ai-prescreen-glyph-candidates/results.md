# Results（ai-prescreen-glyph-candidates）

## 7.1 全套回归（2026-11-28）

| 命令 | 结果 |
|---|---|
| `pnpm run test` | 113 项，112 通过；唯一失败 `样本冻结确定`（已知例外，跑完已 `git checkout -- scripts/stroke-junction-validation/samples.json`）。本 change 新增 6 个测试文件（charlist-args 5、render-palette 4、review-windows 3、review-page 1、ai-prescreen-record 5、ai-prescreen-summary 3）全部通过 |
| `node scripts/production/check-review-gates.mjs` | 5/5 通过，无误拦／漏检 |
| `node scripts/production/status.mjs --check` | consistent（`mismatched:0`）。中途出现过 1 处不一致：并发重建改了候选而索引未更新，重建索引后消失——`ai` 字段本身与文件一致 |

`review-windows.test.mjs` 的 鳞 用例改读冻结候选 `app/test/fixtures/lin-9cde-candidate-0589d4fc.json`：落盘候选会随重建变化，生成失败时没有中线，标题退化成「桥 N 条」。

## 7.2 校准批次（未完成）

- **阻断**：服务端当前对含 横撇 的字生成失败（`generation_failed`，`error: "buildFoldPie is not defined"`），来源是工作区里未提交的 `app/lib/bridges/acute-fold-median.mjs` 改动（引用了尚未定义的 `buildFoldPie`）。校准集 156 字里含 横撇／撇折 的字全部无法出图，批次暂不能跑。
- 已完成部分：按 skill 对 那 走通 prepare → read → write → summary（rev 332d7580，6 笔全 ok，pass）。`--calibrate` 当前输出 `{set:156, reviewed:1, pass:1, ratio:1}`，按阈值 0.2 判「校准未达标」，汇总表里 pass 标「未展示」。注意 那 的人工退回记录针对的是旧 rev 13e3df0e，当前 rev 是用户后来自己修好的版本；校准集按规格只看「人工记录是否 needs_review」，不比 revision——这个口径偏保守，是否改为「人工记录 revision 与当前一致」留给你定。
- 待 WIP 修好后：`--prepare --limit 20` 分批跑完 156 字 → 逐批看图写回 → `--calibrate` 出比例与被误判 pass 的字清单 → 回填本文件并决定 pass 是否可展示。
