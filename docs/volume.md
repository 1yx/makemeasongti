# 全表运行手册

**简体中文** · [English](https://github.com/1yx/makemeasongti/blob/engine/docs/volume-en.md)

如果只有代码，先按 [README](https://github.com/1yx/makemeasongti/blob/engine/README.md) 运行手绘示例。下面的命令假设已在本机取得并核对适用字体、样本和参考资料。所有命令从源码根目录执行。产物只写到本机。

## 安装

```sh
uv sync --locked
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
uv run --no-sync songti --help
```

本次全表环境为 Python 3.11.15、uv 0.10.10、Node.js 26.5.0、pnpm 12.30.1。Python 和 Node 的项目依赖分别由 [`uv.lock`](https://github.com/1yx/makemeasongti/blob/engine/uv.lock)、[`pnpm-lock.yaml`](https://github.com/1yx/makemeasongti/blob/engine/pnpm-lock.yaml) 固定。切分和中线需要 Node。`audit`、`regress` 还需要 Chromium、系统黑体-简和参考包内的文楷 TTF。完整测量在 macOS 验证。缺少指定字体时，程序会停止本次复验。

如果安装的是 wheel，请在项目内创建虚拟环境，并将 Playwright 安装在虚拟环境外层同一项目的 `node_modules`。这样 Node 可以从包内的 [`inspect/screen.mjs`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/inspect/screen.mjs) 向上找到依赖。

## 一条命令重建已有修订版

```text
local/
  library/      原字、样本、结构、轮廓图谱和校验清单
  edition/      仅在未指定 --edition 时读取本地方案
  reference/    独立的原字和外部对照资料
  controls/     盲测稿及与之分离的人工标签
```

```sh
uv run --no-sync python tools/reproduce.py local build/reproduction --edition data/wenjin-2.100 -j 2
```

[`tools/reproduce.py`](https://github.com/1yx/makemeasongti/blob/engine/tools/reproduce.py) 核对两个字表，按原字装配[文津修订方案](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README.md)，独立测量对照组和整卷，最后导出并校验副本。输出目录必须是新目录。`report.json` 保留对照组和整卷的两套统计。整卷有待核项时返回 1，不写 `volume/`。更新验收器后，应另行比较同一对照组在变更前后的逐笔明细。

web 分支的逐字查阅页可以读取本次生成的 `volume/` 或 main 分支的 [`volume/`](https://github.com/1yx/makemeasongti/tree/main/volume)。

## 逐步重建和验证

需要定位一处差异时，将同一流程拆开。下例把文件放在与一键命令不同的目录。

```sh
uv run --no-sync songti assemble local/library data/wenjin-2.100 build/rebuilt
uv run --no-sync songti regress local/reference local/controls build/regression -j 2
uv run --no-sync songti audit local/reference build/rebuilt build/verified -j 2
uv run --no-sync songti publish local/reference build/rebuilt build/verified build/volume
uv run --no-sync songti check build/volume
```

|要查的内容|文件|
|---|---|
|人工确认稿、驳回稿、目标笔号和漏检|`build/regression/evaluation.json`|
|整卷通过数、原因分布与复核队列|`build/verified/summary.json`|
|逐字结论与问题笔号|`build/verified/results.json`，按小写十六进制码位索引|
|原墨、外部对照、已解释的分歧|`build/verified/evidence/<hex>.json`|
|浏览器实测、字体记录|`build/verified/browser/<hex>.json` 与 `build/verified/browser/runtime.json`|
|最终交付（链接指向 main 分支的成稿）|[`build/volume/graphics.txt`](https://github.com/1yx/makemeasongti/blob/main/volume/graphics.txt)、[`glyphs/`](https://github.com/1yx/makemeasongti/tree/main/volume/glyphs)、[`evidence.jsonl`](https://github.com/1yx/makemeasongti/blob/main/volume/evidence.jsonl)、[`catalogue.json`](https://github.com/1yx/makemeasongti/blob/main/volume/catalogue.json)、[`summary.json`](https://github.com/1yx/makemeasongti/blob/main/volume/summary.json) 和 [`checksums.json`](https://github.com/1yx/makemeasongti/blob/main/volume/checksums.json)|

`publish` 要求完整字表按原始顺序通过。它会比对每一笔所属字稿、验收来源、程序指纹与浏览器结果。`check` 检查导出文件间的一致性。保存完整审核材料时，除交付目录外请同时保存验收目录和参考包指纹。

## 不读取笔画方案的推断实验

### 一键比较推断稿与修订稿

```sh
uv run --no-sync python tools/evaluate.py local build/search-run -j 3
```

只需 `library/` 和 `reference/`。可加 `--chars 十蛯` 选择子集，或用 `--strategy fast` 只测首轮。输出目录必须是新目录。

[`tools/evaluate.py`](https://github.com/1yx/makemeasongti/blob/engine/tools/evaluate.py) 在两份候选全部保存后才启动验收。无稿也保留在两份名单里。脚本再按字序和摘要核对每份推断稿、修订稿和原稿来源，检查样本记录是否出现目标字自身。两份稿件都没有待核项时退出状态为 0。有缺稿或待核项时返回 1，报告照常写出。资料缺失、内容不一致和程序异常请查看终端错误。脚本不会自动选取通过稿拼成一卷。

|输出路径|用途|
|---|---|
|`evaluation/report.json`|两组通过率、整字和逐笔问题增减，以及生成阶段提示与最终结论的交叉统计|
|`evaluation/original/report.md`、`evaluation/revised/report.md`|分级、参考来源与问题分布|
|`evaluation/differences/changes.jsonl`|每份改稿对应的修订前后的结论和问题笔号|

### 分阶段执行

长时间推断可拆开运行。以下命令和一键入口各用一套输出目录。

```sh
uv run --no-sync songti infer local/library build/generic --strategy adaptive -j 3
uv run --no-sync songti audit local/reference build/generic build/qa-generic -j 2
uv run --no-sync songti revise local/library build/generic build/proposals -j 2
uv run --no-sync songti audit local/reference build/proposals build/qa-proposals -j 2
```

已分步跑完上述四个目录时，可单独执行 `uv run --no-sync python tools/evaluate.py local build --collect`。它创建 `build/evaluation/`，已有报告不会被覆盖。

这里分别测量原始候选和修订候选。`revise` 只读取原字和候选文件，没有 `qa-generic` 参数。要比较首稿基线，可把 `--strategy` 改为 `fast` 并使用独立的输出目录。生成命令在有缺稿时会返回 1，仍可以单独运行验收并统计缺失。不要用 `&&` 把这些实验串在一起。

要核算重试的收益，可以在相同版本上再生成一批仅做首轮搜索的候选。两次生成的 `run.json` 除 `strategy` 外要完全一致。保留缺稿作为分母的一部分。

```sh
uv run --no-sync songti infer local/library build/fast --strategy fast -j 3
uv run --no-sync songti audit local/reference build/fast build/qa-fast -j 2
uv run --no-sync songti compare build/qa-fast build/qa-generic --output build/retry-difference
uv run --no-sync songti compare build/qa-fast build/qa-proposals --output build/overall-difference
```

### 运行参数与断点恢复

- `-j` 指定工作进程数，默认为 2。
- `--chars 十蛯` 选择子集。实际处理范围会去重并按原表排序。对子集使用单独的目录，并在验收时重复指定范围。
- `infer` 会检查 `run.json` 中的代码、输入、策略和选字范围。中断后重复相同命令即可，允许更改进程数。未写完整或指纹不符的文件先移入 `unpaired/`。其他写入型批次请使用新目录。
- `revise --passes retrace,stems` 可限制修订方法。完整清单和默认次序见 [repair/rules.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/rules.py)。原稿保持不动。启动时登记每个源文件的摘要和缺稿位置，结束时重新检查代码、资料与源文件。输入有变化时请另建目录重跑。

### 读懂日志

批次命令将进度写到标准错误及 `progress.json`，汇总 JSON 输出到标准输出。字稿按码位保存。`search/` 记录检索方式、生成侧疑点、方向修正与中线回退。`edits/` 记录修订方法和父稿摘要。只有 `audit` 的结果用于判定成稿。

|进程状态|含义|
|---|---|
|0|命令执行完成。对照实验仍需查看各组计数。|
|1|推断有缺稿、部分修订未能执行，或验收存在待复核项。未处理的运行错误也可能返回 1，先确认汇总文件已写完。|
|2|常见的参数、文件、输入版本或外部程序错误。按标准错误提示排查。|

## 按层级和对照来源统计

```sh
uv run --no-sync songti stats local/library local/reference build/reproduction/audit --output build/stats-reproduction
uv run --no-sync songti stats local/library local/reference build/qa-generic --output build/stats-generic
uv run --no-sync songti stats local/library local/reference build/qa-proposals --output build/stats-proposals
```

每次指定一个新目录，生成 `report.md` 和 `summary.json`。这里使用已有的验收记录，不启动浏览器。程序核对输入库和参考包的目标表、字序、验收摘要与逐字计数，按 `tier`、最初可用的外部轨迹来源分别汇总。同一个字在两张表中各计一次。后续为了核对笔序换用其他轨迹时，所属分组不变。

子集验收也能统计。分母是本次选中的全部字，含缺稿。`inventory` 是目标表大小，`overall.total` 是此次核验的字数。`issues` 按字去重，一字可涉及多个问题。要追到具体笔号，回看对应的 `results.json`。

## 比较两批稿

```sh
uv run --no-sync songti compare build/qa-generic build/qa-proposals --output build/difference
```

两批验收必须使用同一字表顺序、参考包、验收器和浏览器环境。比较器核对 `results.json` 的摘要、复核名单和逐字标识。相同字稿若给出不同结论，命令会中止并报出字。它只做统计，不回写笔画或验收结果。

- `summary.json` 的 `transitions` 按变更前的状态分行、变更后的状态分列。`passed` 为通过，`review` 为有文件待核，`missing` 为缺稿。后两项之和对应 `audit` 的 `flagged`。
- `gained` 与 `lost` 分别记录新增通过和退回数。即使净增为零，也可能同时救回一个字、退回另一个字。
- `changes.jsonl` 按字表原序给出文件不同的字，包括改动前后状态不变的字。每项含改动前后的摘要、问题类型及笔号。省略 `--output` 只向标准输出打印汇总。

### 整字状态不变时怎样发现新问题

`summary.json` 的 `findings` 只比较前后都有文件的稿件。`added` 和 `removed` 分别是新增和消失的记录数，`with_additions` 是有新增记录的字数。`changes.jsonl` 在每个字的 `findings` 中列出两组明细。一方缺稿时该项为 `null`。缺稿变化单独见 `transitions`。

同一问题按类型和笔号匹配。如果记录指定了 `affected`，就按这支笔和已有的 `geometry.at` 位置匹配。这样移除邻笔的缺陷后，保留下来的问题不会因邻笔名单缩短而重复计数。同一位置重复出现的记录逐条匹配。没有位置的同类记录只能按笔号比较。这里统计独立发现的变化，具体判断仍以两份原始证据为准。
