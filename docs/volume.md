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
  edition/      可编辑笔画方案
  reference/    独立的原字和外部对照资料
  controls/     盲测稿及与之分离的历史标签
```

```sh
uv run --no-sync python tools/reproduce.py local build/reproduction -j 2
```

该脚本核对两个字表，按原字装配，独立测量对照组和整卷，最后导出并校验副本。输出目录必须是新目录。`report.json` 保留对照组和整卷的两套统计。整卷有待核项时返回 1，不写 `volume/`。更新验收器后，应另行比较新旧对照组的逐笔明细。

启动后可在另一个终端打开监看服务。命令会保持前台运行，结束时按 Ctrl+C。

```sh
uv run --no-sync songti monitor build/reproduction/progress.json --port 4419
```

访问[本机进度页](http://127.0.0.1:4419/)。整卷生成后可打开[逐字查阅](http://127.0.0.1:4419/book/#蛯)。若已有监看服务，使用现有页面或换一个端口。网页每隔约两秒读取一次最新计数。浏览器计数只含送入渲染的文件，最终待复核数还包括缺稿和格式问题。

## 逐步重建和验证

需要定位一处差异时，将同一流程拆开。下例把文件放在与一键命令不同的目录。

```sh
uv run --no-sync songti assemble local/library local/edition build/rebuilt-v3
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
|浏览器实测、字体记录|`build/verified-v3/browser/<hex>.json` 与 `runtime.json`|
|最终交付|`build/volume-v3/graphics.txt`、`glyphs/`、`evidence.jsonl`、`catalogue.json`、`summary.json`、`index.html` 和 `checksums.json`|

`publish` 要求完整字表按原始顺序通过。它会比对每一笔所属字稿、验收来源、程序指纹与浏览器结果。`check` 检查导出文件间的一致性。保存完整审核材料时，除交付目录外请同时保存验收目录和参考包指纹。

## 不读取笔画方案的推断实验

```sh
uv run --no-sync songti infer local/library build/adaptive --strategy adaptive -j 4
uv run --no-sync songti audit local/reference build/adaptive build/proof-adaptive -j 2
uv run --no-sync songti revise local/library build/adaptive build/revised -j 2
uv run --no-sync songti audit local/reference build/revised build/proof-revised -j 2
```

这里分别测量原始候选和修订候选。`revise` 只读取原字和候选文件，没有 `proof-adaptive` 参数。要比较首稿基线，可把 `--strategy` 改为 `fast` 并使用独立的输出目录。生成命令在有缺稿时会返回 1，仍可以手动运行下游检查并统计缺失。不要用 `&&` 把这些实验串在一起。

- `-j` 是进程数。默认 2，内存有限时先用 1。每个生成进程还会启动 Node 进程。多进程跑大表时可在启动前设置 `OPENBLAS_NUM_THREADS=1` 和 `OMP_NUM_THREADS=1`。
- `--chars 十蛯` 选择子集。实际处理范围会去重并按原表排序。对子集使用单独的目录，并在验收时重复指定范围。
- `infer` 会检查 `run.json` 中的代码、输入、策略和选字范围。中断后重复相同命令即可，允许更改进程数。未写完整或指纹不符的旧文件先移入 `unpaired/`。其他写入型批次请使用新目录。
- `revise --passes retrace,stems` 可限制修订方法。完整清单和默认次序见 [repair/rules.py](../src/songti/repair/rules.py)。原稿保持不动。
- 需要同时观察多个实验时，用 `songti monitor examples/progress.json`。该示例指向本次全表运行目录。相对路径以配置文件位置为基准。只运行其中一个流程时，可复制配置并删除无关的 `flows` 项。

### 读懂日志

批次命令将进度写到标准错误及 `progress.json`，汇总 JSON 输出到标准输出。字稿按码位保存。`search/` 记录检索方式、生成侧疑点、方向修正与中线回退。`edits/` 记录修订方法和父稿摘要。只有 `audit` 的结果用于判定成稿。

|进程状态|含义|
|---|---|
|0|命令执行完成。对照实验仍需查看各组计数。|
|1|推断有缺稿、部分修订未能执行，或验收存在待复核项。未处理的运行错误也可能返回 1，先确认汇总文件已写完。|
|2|常见的参数、文件、输入版本或外部程序错误。按标准错误提示排查。|

## 比较两批稿

```sh
uv run --no-sync songti compare build/proof-adaptive build/proof-revised --output build/difference
```

两批验收必须使用同一字表顺序、参考包、验收器和浏览器环境。比较器核对 `results.json` 的摘要、复核名单和逐字标识。相同字稿若给出不同结论，命令会中止并报出字。它只做统计，不回写笔画或验收结果。

- `summary.json` 的 `transitions` 按旧状态分行、新状态分列。`passed` 为通过，`review` 为有文件待核，`missing` 为缺稿。后两项之和对应 `audit` 的 `flagged`。
- `gained` 与 `lost` 分别记录新增通过和退回数。即使净增为零，也可能同时救回一个字、退回另一个字。
- `changes.jsonl` 按字表原序给出文件不同的字，包括改动前后状态不变的字。每项含旧稿和新稿的摘要、问题类型及笔号。省略 `--output` 只向标准输出打印汇总。

## 从旧生产树建立本地包

仅在具备原生产资料时使用这一步。下面的 `../v2` 是示例位置，可以替换为可信的本地生产树。导入器会读取旧的结构记录、样本图谱、递归样本来源和独立资料。只拥有整卷成品时，可以取用成稿，但不能由它恢复外部参考包和历史训练资料。

```sh
uv run --no-sync python tools/import_v2.py ../v2 local/library
uv run --no-sync python tools/import_references.py ../v2 local/reference --controls local/controls
uv run --no-sync songti transcribe local/library ../v2/build/book_11062/editions/final-02/graphics.txt local/edition
```

两个适配器都支持 `--book` 指定原生产目录。历史计划中的源文件位置失效时，第一条命令可用 `--pool`、`--csv`、`--standard` 补充实际路径。仍须与原计划中登记的内容指纹一致。模板导入会执行旧树的样本核对模块，只对可信的工作树运行。

首次导入完成后，`src/songti/` 的运行命令不再读取旧树。把 `local/` 四个包和匹配的代码版本放到同一台机器即可复测。新字体只需从[数据格式](data.md)规定的原始输入开始构建自己的候选库。
