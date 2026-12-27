# 文津宋体 2.100 修订方案

本目录保存 11,062 字、133,685 笔的完整修订稿。每个字单独存为 `plans/<小写十六进制码位>.json`。例如[蛯](plans/86ef.json)的每笔都记录了边界和有方向的中线。文件格式见[可编辑笔画方案](../../docs/data.md#可编辑笔画方案)。使用和分发前请阅读[本目录许可说明](LICENSE.md)。

## 版本来源

- 本项目 v2 提交 `e97967428bb47a483b7c8e1871dbfedb77d8ebc0` 的 `releases/gsc-v2.zip`，SHA-256 为 `4d123ff578a00a54ab137f3709862166c01d1425af04b406a82834b196231020`。
- v3 用 [transcribe](../../src/songti/art.py) 将 final-02 的逐笔路径转成原字锚点与切分坐标，保留笔序及中线点序。[origin.json](origin.json) 的 `source` 是原卷 graphics.txt 的 SHA-256。
- 按输入字序拼接各方案文件的 SHA-256 二进制摘要，再计算 SHA-256，结果为 `6427a521fd1536a4616785523b86fcffc75345f5e6e4ee820730b21ccdc80873`。装配输出的 summary.json 中可核对 `plans`。
- 下表记录生产时本地输入的 SHA-256。外部资料的用途见[来源表](../../docs/data.md)。

|输入|SHA-256|
|---|---|
|gsc_db.csv|`9948845f17a7865c0f43efa5bbf9d1fa60ecdce02391083cae1e430e5aad9fde`|
|WenJinMinchoP0-Regular.ttf|`2128e910bb0b335011470f38309678ca83a5f8116a09629d3b37c21b71de7f76`|
|WenJinMinchoP2-Regular.ttf|`62d6cde53928e610c1d836646885b5a20937847c2f0df35de4a8de234fe700bf`|
|WenJinMinchoP3-Regular.ttf|`1a782d99ba924eb5b80a0dabd57d6f49dd04abcbcf61459e23bac28aef39a270`|

## 装配和维护

从仓库根目录执行以下命令。需要另备匹配的 `local/library/input.json` 和 `local/library/font-inputs/`。每字以 `ink` 校验原始路径，轮廓或坐标文本变化时须重新转写。

```sh
uv run --no-sync songti assemble local/library data/wenjin-2.100 build/rebuilt-v3
```

通用推断和独立验收都不读方案。验收针对装配后落盘的字稿，参见[全表运行手册](../../docs/volume.md)。修改时在新目录转写、装配并独立复验，再提交变更字、来源记录及更新的摘要。不要提交进度文件或本地输入库。
