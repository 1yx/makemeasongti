# 文津宋体 2.100 修订方案

**简体中文** · [English](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README-en.md)

本目录保存 11,062 字、133,685 笔的完整修订稿。每个字单独存为 [`plans/<小写十六进制码位>.json`](https://github.com/1yx/makemeasongti/tree/engine/data/wenjin-2.100/plans)。例如[蛯](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/plans/86ef.json)的每笔都记录了边界和有方向的中线，可对照[同字成稿](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/86ef.json)。文件格式见[可编辑笔画方案](https://github.com/1yx/makemeasongti/blob/engine/docs/data.md#可编辑笔画方案)。使用和分发前请阅读[本目录许可说明](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/LICENSE.md)。

## 数据来源与校验

- 方案源自 v1.0.3 点列稿 [`volume/graphics.txt`](https://github.com/1yx/makemeasongti/blob/v1.0.3/volume/graphics.txt)。该文件的 SHA-256 为 `e36b2bf888feb18539c5f7d9e6903cf993677ced2923addfb16d7ae93ac23274`，与 [origin.json](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/origin.json) 的 `source` 一致。
- [transcribe](https://github.com/1yx/makemeasongti/blob/engine/src/songti/art.py) 将逐笔路径转成原字锚点和切分坐标，保留笔序及中线点序。
- 按输入字序拼接各方案文件的 SHA-256 二进制摘要，再计算 SHA-256，结果为 `10bccd5dfa49daeb0d6d3e00982221d8ed0ca36cc65608461dd5b83de59d6bc1`。装配输出的 summary.json 中可核对 `plans`。
- [来源清单](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/sources.json)固定两个公开输入的提交号、文件大小和 SHA-256。P0 常规字重已覆盖全部 11,062 字，包括 196 个基本多文种平面以外的汉字。详见[公开重建步骤](https://github.com/1yx/makemeasongti/blob/engine/docs/volume.md#从公开资料重建)。外部资料的用途见[来源表](https://github.com/1yx/makemeasongti/blob/engine/docs/data.md#文津全表用到的资料)。

2.0.1 沿用这套方案。装配先还原点列稿，随后 `songti centerline` 把每笔的点列转成一条开放 SVG 路径。整卷摘要见[验证报告](https://github.com/1yx/makemeasongti/blob/engine/docs/results.md)。

|输入|SHA-256|
|---|---|
|[gsc_db.csv](https://raw.githubusercontent.com/marpalo/gsc_db.csv/0fffe21c0c3271ca3e711b02867c0e373d94d9c9/gsc_db.csv)|`9948845f17a7865c0f43efa5bbf9d1fa60ecdce02391083cae1e430e5aad9fde`|
|[WenJinMinchoP0-Regular.ttf](https://raw.githubusercontent.com/takushun-wu/WenJinMincho/8895bdbe76e3a5aa2881a479434c447868bc8144/ttf/WenJinMinchoP0-Regular.ttf)|`2128e910bb0b335011470f38309678ca83a5f8116a09629d3b37c21b71de7f76`|

## 方案维护

每份方案的 `ink` 摘要绑定原始轮廓。轮廓或坐标文本变化时须重新转写。通用推断和独立验收都不读取修订方案。修改后应对装配并落盘的字稿独立复验，再一并更新方案、来源记录和摘要。

## 推荐署名

汉字笔画修订方案由 [Make Me a Songti](https://chinese-typing-practice.com/projects/makemeasongti) 提供。项目原创部分采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。

**Markdown**

```markdown
汉字笔画修订方案由 [Make Me a Songti](https://chinese-typing-practice.com/projects/makemeasongti) 提供。项目原创部分采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。
```

**HTML**

```html
汉字笔画修订方案由
<a href="https://chinese-typing-practice.com/projects/makemeasongti">Make Me a Songti</a>
提供。项目原创部分采用
<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>。
```

分享时请保留适用的版权和来源声明。修改过数据时，请说明改动并保留已有的修改记录。署名可按媒介合理调整。
