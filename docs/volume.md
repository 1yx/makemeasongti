# 全表运行手册

如果只有代码，先按 [README](../README.md) 运行手绘示例。下面的命令假设已在本机取得并核对适用字体、样本和参考资料。所有命令从源码根目录执行。产物只写到本机。

## 安装

```sh
uv sync --locked
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
uv run --no-sync songti --help
```

本次全表环境为 Python 3.11.15、uv 0.10.10、Node.js 26.5.0、pnpm 12.30.1。Python 和 Node 的项目依赖分别由 `uv.lock`、`pnpm-lock.yaml` 固定。切分和中线需要 Node。`audit`、`regress` 还需要 Chromium、系统黑体-简和参考包内的文楷 TTF。完整测量在 macOS 验证。缺少指定字体时，程序会停止本次复验。

如果安装的是 wheel，请在项目内创建虚拟环境，并将 Playwright 安装在虚拟环境外层同一项目的 `node_modules`。这样 Node 可以从包内的 `inspect/screen.mjs` 向上找到依赖。

## 一条命令重建已有修订版

```text
local/
  library/      原字、样本、结构、轮廓图谱和校验清单
  edition/      仅在未指定 --edition 时读取本地方案
  reference/    独立的原字和外部对照资料
  controls/     盲测稿及与之分离的历史标签
```

```sh
uv run --no-sync python tools/reproduce.py local build/reproduction --edition data/wenjin-2.100 -j 2
```

该脚本核对两个字表，按原字装配，独立测量对照组和整卷，最后导出并校验副本。输出目录必须是新目录。`report.json` 保留对照组和整卷的两套统计。整卷有待核项时返回 1，不写 `volume/`。更新验收器后，应另行比较新旧对照组的逐笔明细。

启动后可在另一个终端打开监看服务。命令会保持前台运行，结束时按 Ctrl+C。

```sh
uv run --no-sync songti monitor build/reproduction/progress.json --port 4419
```

访问[本机进度页](http://127.0.0.1:4419/)。整卷生成后可打开[逐字查阅](http://127.0.0.1:4419/book/#蛯)。若已有监看服务，使用现有页面或换一个端口。网页每隔约两秒读取一次最新计数。已有整卷时，可以在进度页顶端的“查成稿”输入汉字或 `U+86EF` 一类的码位。直接访问 `/#蛯` 也会进入成稿页。浏览器计数只含送入渲染的文件，最终待复核数还包括缺稿和格式问题。

## 逐步重建和验证

需要定位一处差异时，将同一流程拆开。下例把文件放在与一键命令不同的目录。

```sh
uv run --no-sync songti assemble local/library data/wenjin-2.100 build/rebuilt-v3
uv run --no-sync songti regress local/reference local/controls build/regression-v3 -j 2
uv run --no-sync songti audit local/reference build/rebuilt-v3 build/verified-v3 -j 2
uv run --no-sync songti publish local/reference build/rebuilt-v3 build/verified-v3 build/volume-v3
uv run --no-sync songti check build/volume-v3
```

|要查的内容|文件|
|---|---|
|新旧确认稿、驳回稿、目标笔号和漏检|`build/regression-v3/evaluation.json`|
|整卷通过数、原因分布与复核队列|`build/verified-v3/summary.json`|
|逐字结论与问题笔号|`build/verified-v3/results.json`，按小写十六进制码位索引|
|原墨、外部对照、已解释的分歧|`build/verified-v3/evidence/<hex>.json`|
|浏览器实测、字体记录|`build/verified-v3/browser/<hex>.json` 与 `build/verified-v3/browser/runtime.json`|
|最终交付|`build/volume-v3/graphics.txt`、`glyphs/`、`evidence.jsonl`、`catalogue.json`、`summary.json`、`index.html` 和 `checksums.json`|

`publish` 要求完整字表按原始顺序通过。它会比对每一笔所属字稿、验收来源、程序指纹与浏览器结果。`check` 检查导出文件间的一致性。保存完整审核材料时，除交付目录外请同时保存验收目录和参考包指纹。

## 不读取笔画方案的推断实验

### 一键比较推断稿与修订稿

```sh
uv run --no-sync python tools/evaluate.py local build/search-run -j 3
```

只需 `library/` 和 `reference/`。可加 `--chars 十蛯` 选择子集，或用 `--strategy fast` 只测首轮。输出目录必须是新目录。启动后可用 `uv run --no-sync songti monitor build/search-run/progress.json --port 4420` 查看工作进度。

两份候选全部保存后才启动验收。无稿也保留在两份名单里。脚本再按字序和摘要核对每份推断稿、修订稿和原稿来源，检查样本记录是否出现目标字自身。两份稿件都没有待核项时退出状态为 0。有缺稿或待核项时返回 1，报告照常写出。资料缺失、内容不一致和程序异常请查看终端错误。脚本不会自动选取通过稿拼成一卷。

|输出路径|用途|
|---|---|
|`evaluation/report.json`|两组通过率、整字和逐笔问题增减，以及生成阶段提示与最终结论的交叉统计|
|`evaluation/original/report.md`、`evaluation/revised/report.md`|分级、参考来源与问题分布|
|`evaluation/differences/changes.jsonl`|每份改稿对应的旧结论、新结论和问题笔号|

### 分阶段执行

长时间推断可拆开运行。以下命令和一键入口各用一套输出目录。

```sh
uv run --no-sync songti infer local/library build/generic --strategy adaptive -j 3
uv run --no-sync songti audit local/reference build/generic build/qa-generic -j 2
uv run --no-sync songti revise local/library build/generic build/proposals -j 2
uv run --no-sync songti audit local/reference build/proposals build/qa-proposals -j 2
```

已分步跑完上述四个目录时，可单独执行 `uv run --no-sync python tools/evaluate.py local build --collect`。它创建 `build/evaluation/`，已有报告不会被覆盖。

这里分别测量原始候选和修订候选。`revise` 只读取原字和候选文件，没有 `qa-generic` 参数。要比较首稿基线，可把 `--strategy` 改为 `fast` 并使用独立的输出目录。生成命令在有缺稿时会返回 1，仍可以手动运行下游检查并统计缺失。不要用 `&&` 把这些实验串在一起。

要核算重试的收益，可以在相同版本上再生成一批仅做首轮搜索的候选。两次生成的 `run.json` 除 `strategy` 外要完全一致。命令中的文件夹与 `examples/progress.json` 配套。保留缺稿作为分母的一部分。

```sh
uv run --no-sync songti infer local/library build/fast --strategy fast -j 3
uv run --no-sync songti audit local/reference build/fast build/qa-fast -j 2
uv run --no-sync songti compare build/qa-fast build/qa-generic --output build/retry-difference
uv run --no-sync songti compare build/qa-fast build/qa-proposals --output build/overall-difference
```

### 进程与恢复

- `-j` 是进程数。默认 2，内存有限时先用 1。每个生成进程还会启动 Node 进程。多进程跑大表时可在启动前设置 `OPENBLAS_NUM_THREADS=1` 和 `OMP_NUM_THREADS=1`。
- `--chars 十蛯` 选择子集。实际处理范围会去重并按原表排序。对子集使用单独的目录，并在验收时重复指定范围。
- `infer` 会检查 `run.json` 中的代码、输入、策略和选字范围。中断后重复相同命令即可，允许更改进程数。未写完整或指纹不符的旧文件先移入 `unpaired/`。其他写入型批次请使用新目录。
- `revise --passes retrace,stems` 可限制修订方法。完整清单和默认次序见 [repair/rules.py](../src/songti/repair/rules.py)。原稿保持不动。启动时登记每个源文件的摘要和缺稿位置，结束时重新检查代码、资料与源文件。输入有变化时请另建目录重跑。
- 需要同时观察多个实验时，用 `songti monitor examples/progress.json`。该示例指向本次全表运行目录。相对路径以配置文件位置为基准。只运行其中一个流程时，可复制配置并删除无关的 `flows` 项。

### 定位运行慢的字

`infer` 给每个空闲的进程分配一个字。`active.json` 列出当前已分配的字及经过的秒数，最长约每两秒更新一次。页面只展示最近 15 秒内的活动记录，任务完成后清空。`最近` 指最后完成的字，与仍在处理的列表分开。

`timings.jsonl` 每收到一个结果追加一行，包含字符、分配到收回结果的时长、选中的策略和是否缺稿。首批耗时包含进程初始化。并行时各字耗时有重叠，不能相加当作总耗时。中断重跑会追加新的尝试。用[耗时统计工具](../tools/profile_search.py)分别查看整批和其中的规范表一至三级。它可以在运行中读取。

```sh
uv run --no-sync python tools/profile_search.py build/generic
uv run --no-sync python tools/profile_search.py build/generic --gsc local/library
```

- `selected` 表示范围内的目标数，`observations` 是读取的完整计时行数。`latest` 只统计每字最后一条完整记录。进行中的字尚无新计时。`slowest` 最多列出 10 字。
- `routes` 按实际尝试的路径 `tried` 和选中的稿件 `winner` 分组。`fast+wide` 选回 `fast` 表示扩大检索后仍保留首稿。缺稿归入 `missing`。无法核实检索路径时归入 `unknown`。
- `seconds` 为组内累计秒数，`share` 为其占全部最近记录累计用时的百分比。`median` 和 `p95` 分别给出中位数和从小到大排在第 95 百分位的用时。`slowest_5_percent` 取最慢的 5%，字数向上取整。计时覆盖一个字的全部搜索，不能据此单独计算某一步多花的时间。

要核对每字最终结果，使用验收目录里的记录。活动文件、计时日志都不参与断点恢复、排序或验收。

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

- `summary.json` 的 `transitions` 按旧状态分行、新状态分列。`passed` 为通过，`review` 为有文件待核，`missing` 为缺稿。后两项之和对应 `audit` 的 `flagged`。
- `gained` 与 `lost` 分别记录新增通过和退回数。即使净增为零，也可能同时救回一个字、退回另一个字。
- `changes.jsonl` 按字表原序给出文件不同的字，包括改动前后状态不变的字。每项含旧稿和新稿的摘要、问题类型及笔号。省略 `--output` 只向标准输出打印汇总。

### 整字状态不变时怎样发现新问题

`summary.json` 的 `findings` 只比较前后都有文件的稿件。`added` 和 `removed` 分别是新增和消失的记录数，`with_additions` 是有新增记录的字数。`changes.jsonl` 在每个字的 `findings` 中列出两组明细。一方缺稿时该项为 `null`。缺稿变化单独见 `transitions`。

同一问题按类型和笔号匹配。如果记录指定了 `affected`，就按这支笔和已有的 `geometry.at` 位置匹配。这样移除邻笔的缺陷后，保留下来的问题不会因邻笔名单缩短而重复计数。同一位置重复出现的记录逐条匹配。没有位置的同类记录只能按笔号比较。这里统计独立发现的变化，具体判断仍以两份原始证据为准。

## 导出三级站点清单

已有完整的 `volume/` 后，可以单独导出规范表内的 8,105 字。先准备 `local/site/kRSUnicode.txt`，格式见[站点资料](data.md#站点资料)。可选的 `preferred.txt` 只用于挑选展示样本。若没有此文件，去掉两条命令中的 `--preferred` 及后面的路径。

```sh
uv run --no-sync python tools/export_site.py build/reproduction/volume local/library local/site/kRSUnicode.txt build/site --preferred local/site/preferred.txt
uv run --no-sync python tools/export_site.py build/reproduction/volume local/library local/site/kRSUnicode.txt build/site --preferred local/site/preferred.txt --check
```

导出时先校验整卷、候选库和各字的正式笔序，再按一级 3,500、二级 3,000、三级 1,605 的原字序写出三个 `gsc_tier_N.txt`。字符、轮廓和中线保持原字节。整卷中另外 2,957 字保留在 `volume/` 内。`--check` 校验本地文件，再用原始输入和原生成时间重建临时副本，比较所有文件的摘要。

`site-manifest.json` 的 `schema` 为 1。发布指纹用 JavaScript 按码位排序并对每份字稿计算 SHA-256。三个分级文件与同次导出的清单须一起使用。`summary.json` 中的 `missing` 列出没有独立展示样本的写法，`unplaced` 列出无法区分写法的字，`dropped` 列出为避免误亮邻笔而没有着色的字。这些字都保留在清单里。

### 在 100 像素页面中检查高亮

使用 `build/reproduction/volume` 和 `build/site` 的默认位置时，运行 `uv run --no-sync songti monitor examples/progress.json --port 4419`。监看页只在站点来源与当前整卷的 `graphics.txt` 摘要一致时提供[查部首](http://127.0.0.1:4419/radicals/#玩)入口。换用其他目录时，把配置中的 `volume` 和 `site` 改成相对于配置文件的目录。`site` 可省略。

输入单字或 `U+` 码位，也可以按部首、级别、嵌套、位置和写法筛选。点选笔号能单独看一笔，再点一次回到部首高亮。通过“查看运笔”打开同一字的中线播放页。原始清单字段在右侧详情中。

监看服务运行时，在另一个终端执行以下命令。程序逐页比较网页 SVG 和分级文件，按清单核对笔号并检查 100 px 下的空笔和裁切。它只检查本站的展示结果，不会改写独立验收结论。

```sh
node tools/check_site.mjs build/site 4419
```

## 从旧生产树建立本地包

仅在具备原生产资料时使用这一步。下面的 `../v2` 是示例位置，可以替换为可信的本地生产树。导入器会读取旧的结构记录、样本图谱、递归样本来源和独立资料。只拥有整卷成品时，可以取用成稿，但不能由它恢复外部参考包和历史训练资料。

```sh
uv run --no-sync python tools/import_v2.py ../v2 local/library
uv run --no-sync python tools/import_references.py ../v2 local/reference --controls local/controls
# 仅在要从旧稿重新转写一套本地方案时执行下一行
uv run --no-sync songti transcribe local/library ../v2/build/book_11062/editions/final-02/graphics.txt local/edition
```

两个适配器都支持 `--book` 指定原生产目录。历史计划中的源文件位置失效时，第一条命令可用 `--pool`、`--csv`、`--standard` 补充实际路径。仍须与原计划中登记的内容指纹一致。模板导入会执行旧树的样本核对模块，只对可信的工作树运行。

首次导入完成后，`src/songti/` 的运行命令不再读取旧树。使用仓库方案时，复测需要匹配的代码版本和 `local/` 下的 library、reference、controls 三个包。新字体只需从[数据格式](data.md)规定的原始输入开始构建自己的候选库。
