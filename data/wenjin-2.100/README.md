# 文津宋体 2.100 修订方案

**简体中文** · [English](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README-en.md)

本目录保存 11,062 字、133,685 笔的完整修订稿。每个字单独存为 [`plans/<小写十六进制码位>.json`](https://github.com/1yx/makemeasongti/tree/engine/data/wenjin-2.100/plans)。例如[蛯](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/plans/86ef.json)的每笔都记录了边界和有方向的中线，可对照[同字成稿](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/86ef.json)。文件格式见[可编辑笔画方案](https://github.com/1yx/makemeasongti/blob/engine/docs/data.md#可编辑笔画方案)。使用和分发前请阅读[本目录许可说明](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/LICENSE.md)。

## 数据来源与校验

- 方案源自 main 分支的 [`volume/graphics.txt`](https://github.com/1yx/makemeasongti/blob/main/volume/graphics.txt)。该文件的 SHA-256 为 `14db88095a97d0a079f1b93f761a683f0a6adafe2d9b1649cba5a05f4318ed3c`，与 [origin.json](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/origin.json) 的 `source` 一致。
- [transcribe](https://github.com/1yx/makemeasongti/blob/engine/src/songti/art.py) 将逐笔路径转成原字锚点和切分坐标，保留笔序及中线点序。
- 按输入字序拼接各方案文件的 SHA-256 二进制摘要，再计算 SHA-256，结果为 `5e0d11a537e1ea381e8f02767968e915d4b801cf9c0777def1085376cc1be8f6`。装配输出的 summary.json 中可核对 `plans`。
- 下表记录生产时本地输入的 SHA-256。外部资料的用途见[来源表](https://github.com/1yx/makemeasongti/blob/engine/docs/data.md#文津全表用到的资料)。

|输入|SHA-256|
|---|---|
|gsc_db.csv|`9948845f17a7865c0f43efa5bbf9d1fa60ecdce02391083cae1e430e5aad9fde`|
|WenJinMinchoP0-Regular.ttf|`2128e910bb0b335011470f38309678ca83a5f8116a09629d3b37c21b71de7f76`|
|WenJinMinchoP2-Regular.ttf|`62d6cde53928e610c1d836646885b5a20937847c2f0df35de4a8de234fe700bf`|
|WenJinMinchoP3-Regular.ttf|`1a782d99ba924eb5b80a0dabd57d6f49dd04abcbcf61459e23bac28aef39a270`|

## 装配和维护

从仓库根目录执行以下命令。需要另备匹配的 `local/library/input.json` 和 `local/library/font-inputs/`。每字以 `ink` 校验原始路径，轮廓或坐标文本变化时须重新转写。

```sh
uv run --no-sync songti assemble local/library data/wenjin-2.100 build/rebuilt
```

通用推断和独立验收都不读方案。验收针对装配后落盘的字稿，参见[全表运行手册](https://github.com/1yx/makemeasongti/blob/engine/docs/volume.md)。修改时在新目录转写、装配并独立复验，再提交变更字、来源记录及更新的摘要。不要提交进度文件或本地输入库。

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
