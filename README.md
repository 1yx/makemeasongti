# Songti · 宋体笔画引擎

从一幅完整的宋体字形中，提取按笔顺排列的轮廓和带方向的中线。每笔都有自己的 SVG 路径和一条从起笔到收笔的折线，适合在 **100 × 100 像素**的界面里逐笔播放。

把「十」的横、竖调换，合成图完全一样，播放时笔顺就错了。这个项目把**生成候选**和**独立验收**分开。验收只读落盘稿、原字和外部对照资料。

|我想做什么|入口|
|---|---|
|用自己绘制的样本试一遍|[运行小例子](#运行小例子)|
|了解切分、中线、笔顺与验收各自怎么做|[算法与代码地图](docs/algorithm.md)|
|接入字库、导入笔画方案、查看文件格式|[数据格式](docs/data.md)|
|复现整卷、检查结果、打开网页|[全表运行手册](docs/volume.md)|
|按 IDS 生成部首高亮与三级字表|[导出站点清单](docs/volume.md#导出三级站点清单)|
|找出最慢的字，统计重试成本|[耗时分析](docs/volume.md#定位运行慢的字)|
|查看全表测量、失败样本与限制|[验证报告](docs/results.md)|
|增加规则、测试或数据适配器|[贡献指南](CONTRIBUTING.md)|

## 运行小例子

需要 Python 3.11 或更新版本、uv、Node.js。以下命令从仓库根目录运行。Python 依赖由 `uv.lock` 固定。示例只用手绘矩形，不下载字库，也不需要浏览器。

```sh
uv sync --locked
uv run --no-sync python examples/make_sample.py build/sample
uv run --no-sync songti prepare build/sample build/mini
uv run --no-sync songti infer build/mini build/demo --chars 十 -j 1
uv run --no-sync python examples/measure_sample.py build/sample build/demo --html build/direction.html
```

例子用三个略有宽窄差异的十字形作样本。目标「十」只有整字墨迹、横竖两笔的名称和大致位置，样本库里没有它的分笔图。打开 `build/demo/glyphs/5341.json` 可看到两个轮廓和两条中线。

双击 `build/direction.html`，可以在离线页面里同步播放两份字稿。拖动滑块观察第一笔。最后一条命令保留几何形状，临时翻转第一笔的方向。两份稿件的缺墨、溢墨像素数都是 `[0, 0]`。第二份会报告第 1 笔方向冲突。原文件保持不变。只需终端输出时可以省略 `--html build/direction.html`。这只演示几何检查，全量验收还需外部逐笔证据和浏览器测量。

首次创建目录和输出示例网页时请用新路径。`infer` 可在相同数据、代码、策略和选字范围下断点续跑。重复小例子时可直接从 `infer` 开始。已有网页时，最后一步改用新的 HTML 文件名，或省略 `--html` 参数和文件名。

## 两种输入，一套验收

- **从整字推断**。`prepare` 将原字、部件骨架和已有的样本笔画编成输入库。`infer` 排除本字模板后生成候选。`revise` 可以在新目录提出几何修订。
- **从笔画方案重建**。`transcribe` 把整卷分笔稿转换成可编辑的方案，`assemble` 按方案和原字锚点重建。方案保留切线、笔顺和有向轨迹，属于作品数据。
- **验收与交付**。`audit` 在浏览器里测量墨迹，再逐笔检查归属、轨迹、笔序与方向。`regress` 用盲测样本统计误拦、误放和指定笔号检出。`publish` 只将全表通过且证据匹配的版本写到本机。`stats` 按字表层级和外部对照来源统计通过、待核与缺稿。`compare` 对照两批验收的增减和具体笔号。`check` 验证副本完整性。`monitor` 提供实时进度和逐笔查阅。

在文津宋体修订版上，已从原字与笔画方案重建 **11,062 字、133,685 笔**，并逐字通过独立复验。这个数字衡量修订版的复现能力。

通用推断排除本字样本，能为全部 11,062 字生成候选。完成自动几何修订后，**10,549 字通过独立验收，513 字待复核**。规范表内通过 7,882 / 8,105 字。各阶段的增减、耗时与限制见[验证报告](docs/results.md)。

准备好本地资料后，两条命令可以分别重建修订版和测量通用推断。使用新输出目录。第二条会分别验收原稿和几何修订稿，统计新增通过和退回。完整前提和退出状态见[运行手册](docs/volume.md)。

```sh
uv run --no-sync python tools/reproduce.py local build/edition-run -j 2
uv run --no-sync python tools/evaluate.py local build/search-run -j 3
```

## 测试

```sh
uv run --no-sync python -m unittest discover -s tests
node --test tests/*.test.mjs
uv run --no-sync songti --help
```

完整的四象限对照在装有黑体-简的 macOS 上验证，另需锁定版本的 Playwright、Chromium 和独立参考包。[运行手册](docs/volume.md)说明了这些前提和运行步骤。

## 代码与资料范围

仓库包含引擎、测试、工具、文档、手绘示例和[文津 2.100 的 11,062 份修订方案](data/wenjin-2.100/README.md)。方案有[独立的许可说明](data/wenjin-2.100/LICENSE.md)，不打入 Python wheel。生产字体、字表、逐笔图、标准文件、训练样本、历史标签及整卷产物单独保存在本机。只有代码时可以运行小例子和自动测试。复现具体字体的全表结果需要相应的本地资料。

第三方资料的来源和作用见[数据格式](docs/data.md)。分发字体、资料或由它们生成的图形前，请逐项核对相应许可。
