# 字稿使用指南

**简体中文** · [English](https://github.com/1yx/makemeasongti/blob/engine/docs/volume-en.md)

## 从公开资料重建

使用 Python 3.11 或更新版本和 uv。输出目录应为尚不存在的新路径。

```sh
git clone --single-branch --branch engine https://github.com/1yx/makemeasongti.git
cd makemeasongti
uv run --frozen songti rebuild data/wenjin-2.100 build/wenjin --download
```

[重建工具](https://github.com/1yx/makemeasongti/blob/engine/src/songti/rebuild.py)读取[公开来源清单](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/sources.json)，先校验两个下载文件的大小和 SHA-256，再按 CSV 行序提取整字轮廓。每个轮廓都须匹配对应方案的 `ink`。随后 `assemble` 展开锚点和接缝，按原顺序保留中线点。只有当字数、笔数和整卷 SHA-256 与 [origin.json](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/origin.json) 一致时，才会保存完整输出。

| `build/wenjin/` 下的文件 | 用途 |
|---|---|
| `inputs/input.json` | CSV 顺序、原始笔画数。CSV 没有笔顺码，`official` 留为 `null` |
| `inputs/font-inputs/<hex>.json` | 字符、整字轮廓和字体摘要，可交给 `assemble` |
| `drawings/glyphs/<hex>.json` | 按笔顺排列的 SVG 轮廓和有向中线 |
| `drawings/graphics.txt` | 按字表顺序拼接的 UTF-8 JSON Lines，每行一个字 |
| `drawings/summary.json`、`report.json` | 方案摘要、字数、笔数及输入和输出摘要 |

成功重建说明字稿与记录的版本一致。独立验收另需笔顺规范、对照轨迹和浏览器测量。此命令不生成验收结论、`evidence.jsonl` 或 `catalogue.json`。[公开成稿](https://github.com/1yx/makemeasongti/tree/main/volume)附带这些记录。

### 复现发布版的 SVG 路径

`rebuild` 恢复编辑方案中的原始点列。从上一步的工作稿生成 2.0.1 的三字段单字文件，再从磁盘核对曲线。

```sh
uv run --frozen songti centerline build/wenjin/drawings/graphics.txt build/svg -j 6
uv run --frozen songti check-centerline build/wenjin/drawings/graphics.txt build/svg -j 6
```

`build/svg/graphics.txt` 应与 [2.0.1 的整卷](https://github.com/1yx/makemeasongti/blob/v2.0.1/volume/graphics.txt) 逐字节一致，SHA-256 为 `3c484bef61439e2fb64ae702f208533afe8d542d65eb7aa65e40dd86782b8a7a`。

### 离线使用

预先运行 `uv sync --frozen` 安装依赖。将[字体原文件](https://raw.githubusercontent.com/takushun-wu/WenJinMincho/8895bdbe76e3a5aa2881a479434c447868bc8144/ttf/WenJinMinchoP0-Regular.ttf)和[字表原文件](https://raw.githubusercontent.com/marpalo/gsc_db.csv/0fffe21c0c3271ca3e711b02867c0e373d94d9c9/gsc_db.csv)下载到 `build/sources/`，保留原始字节和换行。下列命令使用本地文件，参数顺序为字体、字表。

```sh
uv run --no-sync songti rebuild data/wenjin-2.100 build/offline \
  --files build/sources/WenJinMinchoP0-Regular.ttf build/sources/gsc_db.csv
```

### 只生成输入或试改方案

已有完整输出时可以直接复用其中的 `inputs/`。也可以给任一重建命令加上 `--inputs-only`，只提取原始轮廓并检查锚点。下面用生成的输入单独装配「袴」和「蛯」。

```sh
uv run --frozen songti rebuild data/wenjin-2.100 build/prepare --download --inputs-only
uv run --frozen songti assemble build/prepare/inputs data/wenjin-2.100 build/pair --chars 袴蛯
```

试改方案时，将第二条命令中的方案目录换成自己的副本。修改后的字稿需要重新验收。

## 试用几何修订

先运行 [README 中的示例](https://github.com/1yx/makemeasongti/blob/engine/README.md#demo)。示例用手绘矩形生成输入和「十」的候选稿。接着在同一目录运行下列命令，修订结果请使用新目录。

```sh
uv run --no-sync songti revise build/mini build/demo build/revised --chars 十 -j 1
uv run --no-sync python examples/measure_sample.py build/sample build/revised --html build/revised.html
```

打开 `build/revised.html`，观察横、竖两笔的顺序和运笔方向。原稿保留在 `build/demo/`。如果原稿已经符合几何条件，修订前后的轮廓可以相同。

## 查阅公开成稿

[main 分支](https://github.com/1yx/makemeasongti/tree/main/volume)提供可直接使用的字稿。打开[「宋」的 JSON](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/5b8b.json)，`strokes[0]` 是第一笔的轮廓，`centerline[0]` 是它从起笔到收笔的 SVG 路径。各字段见[数据格式](https://github.com/1yx/makemeasongti/blob/engine/docs/data.md)。

|文件|内容|
|---|---|
|[graphics.txt](https://github.com/1yx/makemeasongti/blob/main/volume/graphics.txt)|按字表顺序排列的字稿，每行一字|
|[catalogue.json](https://github.com/1yx/makemeasongti/blob/main/volume/catalogue.json)|笔顺码与资料来源|
|[evidence.jsonl](https://github.com/1yx/makemeasongti/blob/main/volume/evidence.jsonl)|逐字验收证据|
|[summary.json](https://github.com/1yx/makemeasongti/blob/main/volume/summary.json)|字数、笔画数与版本摘要|

## 运行引擎

### 运行参数与断点恢复

- `-j` 指定工作进程数，默认为 2。
- `--chars 十` 选择子集。实际处理范围会去重并按原表排序。对子集使用单独的目录，并在验收时重复指定范围。
- `infer` 会检查 `run.json` 中的代码、输入、策略和选字范围。中断后重复相同命令即可，允许更改进程数。未写完整或指纹不符的文件先移入 `unpaired/`。其他写入型批次请使用新目录。
- `revise --passes retrace,stems` 可限制修订方法。完整清单和默认次序见 [repair/rules.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/rules.py)。原稿保持不动。启动时登记每个源文件的摘要和缺稿位置，结束时重新检查代码、资料与源文件。输入有变化时请另建目录重跑。

### 读懂日志

批次命令将进度写到标准错误及 `progress.json`，汇总 JSON 输出到标准输出。字稿按码位保存。`search/` 记录检索方式、生成侧疑点、方向修正与中线回退。`edits/` 记录修订方法和父稿摘要。只有 `audit` 的结果用于判定成稿。

|进程状态|含义|
|---|---|
|0|命令执行完成。对照实验仍需查看各组计数。|
|1|推断有缺稿、部分修订未能执行，或验收存在待复核项。未处理的运行错误也可能返回 1，先确认汇总文件已写完。|
|2|常见的参数、文件、输入版本或外部程序错误。按标准错误提示排查。|

## 解读对比结果

`songti compare` 比较两批已验收的字稿。比较时使用相同的字表顺序、对照资料、验收器和浏览器环境。`transitions` 记录通过（`passed`）、待复核（`review`）和缺稿（`missing`）之间的变化。新增通过的 `gained` 和退回的 `lost` 要分开看，避免一增一减相互抵消。具体例子见[验证报告](https://github.com/1yx/makemeasongti/blob/engine/docs/results.md)。

### 整字状态不变时怎样发现新问题

`summary.json` 的 `findings` 只比较前后都有文件的稿件。`added` 和 `removed` 分别是新增和消失的记录数，`with_additions` 是有新增记录的字数。`changes.jsonl` 在每个字的 `findings` 中列出两组明细。一方缺稿时该项为 `null`。缺稿变化单独见 `transitions`。

同一问题按类型和笔号匹配。如果记录指定了 `affected`，就按这支笔和已有的 `geometry.at` 位置匹配。这样移除邻笔的缺陷后，保留下来的问题不会因邻笔名单缩短而重复计数。同一位置重复出现的记录逐条匹配。没有位置的同类记录只能按笔号比较。这里统计独立发现的变化，具体判断仍以两份原始证据为准。
