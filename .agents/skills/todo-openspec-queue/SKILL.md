---
name: todo-openspec-queue
description: 把 TODO.md 当作 openspec 提案的执行队列，无人值守地自上而下逐个实现：每条未勾选项＝一个未实现的 change；用 openspec-apply-change 做完 → 勾选 TODO.md → 提交一次 → 立刻做下一条，TODO.md 未全部勾完不得停。遇到需要大规模改码才能验证的难题，用 openspec propose 新提案并把 change name 按执行顺序插进 TODO.md；验证效果不佳就回撤；卡住先查代码与文档、再联网搜索找方法。用户说「按 TODO.md 做」「继续做 TODO」「做下一项」「实现 TODO 列表」「从上到下做」时使用。
---

# 按 TODO.md 队列实现 openspec 提案（todo-openspec-queue）

## 无人值守（先读这条）

- 用户不在电脑前。本流程一旦开始就**连续执行到 TODO.md 全部勾完**：每完成一项、提交之后，不等确认、不汇报等待、不问「是否继续」，直接开始下一项。中途的汇报只写进提交信息和记录文件，不是停下来等回复。
- 任何情况下都不要用提问结束一轮：需要用户决定的事，按本文「遇到难题」「回撤」两节的规则自行决定并记录，然后继续。
- 一项卡住不等于整个队列卡住：该项保持未勾，记下卡点，转做下一项；后面的项做完后回头再试卡住的项，每轮换一种做法（换思路、换数据、换工具），直到 TODO.md 没有可做的项为止。
- 遇到不懂的问题先自己查：`rg` 代码、读该 change 的 proposal／design、`git log` 找先例、`SCRIPT-ISSUES.md` 找已记录的坑；仍解决不了就**联网搜索**（z_ai_search 查报错、库行为、算法方法；Context7 查库文档），把找到的方法验证后再用，并在记录里写明来源。
- 长时间运行的命令（全量重建、大回归）失败就按全局约定退避重试（1 分→2 分→4 分），不要因为一次失败放弃该项。

## 原则

- `TODO.md` 每行 `- [ ] <change-name>` 对应 `openspec/changes/<change-name>/` 一个提案；未勾选＝未实现，勾选＝已实现并提交。只做 TODO.md 里有的条目，不自己发明、不跳项、不并行。
- 顺序即优先级：从上到下，一次只做一个 change。当前项 = 第一条未勾选项。
- 「实现完成」= 该 change 的 `tasks.md` 全部勾完，且提案写的验收条件达成（通常是 `pnpm run test` 全绿、`node scripts/production/check-review-gates.mjs` 无误拦漏检、代表字指标达到设计里写的数）。做了一部分不算完成，不勾 TODO.md。
- 归档与主规格同步（openspec-archive-change）不在本流程内，用户另行批量处理；实现期间不动 `openspec/specs/` 与 `archive/`。

## 流程

1. 读 `TODO.md` 与 `openspec/changes/<change-name>/`（proposal、design、specs、tasks）。目录不存在或名字对不上 → 不猜、不跳：在 `openspec/changes/` 里按名字找近似目录，找不到就把该项记为「缺提案」，用 openspec propose 按条目名补一份提案再继续。
2. 用 openspec-apply-change 实现：按 tasks.md 顺序做，边做边勾 tasks.md；代表字、基线字表、验收命令以提案为准，不另立标准。
3. 做完跑验收：`pnpm run test`（已知例外见 `样本冻结确定`）、`node scripts/production/check-review-gates.mjs`、提案里点名的回归脚本。结果写进提交信息。
4. 勾选 `TODO.md` 对应行，提交一次（见下节）。
5. 回到第 1 步取下一条未勾选项。全部勾完才停；停之前把整个过程（每项的结果、回撤、新提案、仍未解决的卡点）汇总成一份报告。

## 提交

- 一个 change 完成时提交一次：代码、回归测试、该 change 的 `tasks.md`（全勾）、`TODO.md`（勾选）一起提；数据产物（`data/`、`build/`）按仓库惯例另起 `data+build:` 提交。
- 提交信息沿用仓库风格：`feat(模块): 做了什么——机制要点；代表字前后指标；回归 <脚本名> N 条；pnpm test N/N；gates N/N。openspec <change> n/n；TODO 勾选第 N 项`。一行写完，不写套话。
- 中途只有在阶段成果能独立成立（测试绿）时才单独提交，信息里注明 `openspec <change> n/m（x.y 进行中）`，TODO.md 不勾。

## 遇到难题：新提案

- 判定：当前任务要先解决一个提案范围外的基础问题，且验证它需要大规模改代码（新模块、改公共算法、改数据口径）→ 不在当前 change 里顺手做，用 openspec propose 新建提案。
- 提案内容照常（proposal、design、specs、tasks），验收条件写成可跑的命令与数字；说明它与当前 change 的依赖关系。
- 提交 `docs(openspec): propose <new-change>`。
- 把 `<new-change>` 按执行顺序插进 TODO.md：放在最后一个已勾选项之后、其余未勾选项之前（即下一个执行的位置）；被卡住的当前项保持未勾，新提案做完后再回到它。提交 `docs(TODO): <new-change> 按执行顺序插到第 N 位（一句话理由）`。
- 回到第 1 步：现在队首是新提案，先做它。

## 验证效果不佳：回撤

- 判定：验收数字没达到、或代表字变差、或要以放宽门槛为代价才过 → 回撤这次尝试，不勾 TODO.md，不硬凑。
- 未提交的改动：`git checkout -- <文件>`／`git stash` 清掉；已提交的：`git revert <提交>`。回撤后 `pnpm run test` 仍须全绿。
- 试过的路和为什么不行，用一段话记进该 change 的 `design.md`（或 `SCRIPT-ISSUES.md`，按问题性质），单独提交一次 `docs(...)`，避免下次重走。
- 回撤后若问题属于「难题」范畴，转走上面的新提案流程；否则换一种做法重试当前任务。两次重试仍不行就把卡点（现象、试过的路、缺什么证据）写进该 change 的 `design.md`，该项保持未勾，转做下一项，之后再回来。

## 记录

- 无人值守期间，记录文件就是给用户的汇报：每项的结果写进提交信息；卡点、回撤原因、联网找到的方法与来源写进对应 change 的 `design.md`，算法级的坑写进 `SCRIPT-ISSUES.md`（按其条目格式）。
- 不在代码里留 TODO／FIXME 之类标记；需要说明就写正常注释。

## 自检

- 开始前：当前项是 TODO.md 第一条未勾选项？`openspec/changes/` 里有同名目录？
- 每轮结束前：有没有停下来等用户？TODO.md 还有未勾项就必须已经在做下一项。
- 结束前：tasks.md 全勾？验收命令跑过且数字写进提交信息？TODO.md 勾了对应行且只勾了这一行？`git status` 干净？
- 新提案：`docs(openspec): propose` 与 `docs(TODO): 插入` 两个提交都有？插入位置在已勾选项之后？
