# 字体 BUG 登记

在 [font-bugs.json](font-bugs.json) 的 `issues` 数组中追加已确认的原字缺陷。每条记录只描述一处局部缺陷。一个笔画有两处缺陷时分开登记。

| 字段 | 用途 |
|---|---|
| `id` | 唯一编号，供复核页引用 |
| `char`、`stroke`、`name` | 复核时的字、从 1 开始的笔号和笔名，仅供人工定位 |
| `font`、`font_sha256` | 原始字体文件名和文件版本摘要 |
| `outline_sha256` | 字体输入 JSON 中 `path` 字符串的 UTF-8 字节摘要。使用 SHA-256，与现有 `hash` 字段一致 |
| `type`、`rail` | 目前支持 `rail_notch`，`upper` 为上缘，`lower` 为下缘 |
| `points` | 字体坐标，按顺时针记录缺口起点、尖点、终点。上缘从左向右，下缘从右向左 |
| `observation` | 原字证据和影响范围 |

## 生效条件

字体版本、原字路径都匹配，笔画上三点形成两段连续直边，缺口两侧沿同一水平笔缘延伸，且至少一段缺口边可在原字轮廓中直接找到。只凭笔号、字名或邻笔切分桥不能生效。字体升级、原字轮廓变化或切分结果不再包含该缺口时，保留记录供追溯，重新按普通轮廓检查。

拆边时仅在测量副本上连接缺口两端，另外保留原始边数和缺口坐标。原始轮廓仍用于接缝与邻笔重叠检查。涉及该缺陷的笔缘不参与接缝上限归纳，命中的笔画不作为规则页示例。登记不改变切分、五维、生产验收或人工审核状态。

## 更新复核页

在 v2 根目录依次执行以下命令。第一条重建拆边数据和规则页，第二条更新原字矢量对照。

```sh
.venv/bin/python -m bench.horizontal_edges
.venv/bin/python -m bench.horizontal_ab
.venv/bin/python -m unittest tests.test_font_bugs
```

在[横画拆边页](http://localhost:4426/horizontal-edges.html)的「已确认字体 BUG」中查看本次实际匹配的笔画。
