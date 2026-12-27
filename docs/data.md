# 数据格式与来源

## 通用字稿

`graphics.txt` 是 UTF-8 JSON Lines，每行一个字。单字也可以写到 `glyphs/<hex>.json`。下面是手绘矩形示意，坐标与任何生产字体无关。

```json
{
  "char": "一",
  "strokes": ["M 100 450 L 800 450 L 800 410 L 100 410 Z"],
  "medians": [[[106, 430], [794, 430]]]
}
```

- `char` 是一个 Unicode 标量。文件名用小写十六进制，不带 `U+` 和前导零。保留原始码位，不做兼容归一化。例如「裏」与「裏」分别保存为 `88cf.json`、`f9e7.json`。
- `strokes[i]` 与 `medians[i]` 成对，数组从 0 开始，问题报告和查阅页从第 1 笔开始计数。中线至少两个有限的二维点，点序决定运笔方向。
- 字形采用 1024 单位坐标，横轴向右，纵轴向上。显示为边长 `s` 的正方形时，屏幕位置为 `(x × s / 1024, (900 − y) × s / 1024)`。
- 输出绝对路径命令 `M L Q C Z`，每个命令及参数用空白分隔。每段都写命令，不依赖省略写法。每笔按偶奇规则填充，多笔在同一画布上叠加。交叉处可以有多笔共同拥有的真实墨迹。
- 只有上述三个字段属于字稿。版本、修订和验收证据另存，便于把同一份字稿交给独立程序检查。

## 新字体的最小输入

[make_sample.py](../examples/make_sample.py) 能写出完整的小型输入。已有字表和字形时，按它的结构替换下面四项，然后运行 `songti prepare SOURCE LIBRARY`。

|相对路径|内容|
|---|---|
|`input.json`|有序对象。键是单字，值含 `count` 和 `official`。顺序决定批量选择和最终导出顺序。`official` 为笔顺码字符串，未知时填 `null`。|
|`font-inputs/<hex>.json`|含 `char` 与整字 SVG `path`，可附原字体的 `font_sha256`。每个目标字均要具备整字轮廓。|
|`catalog.json`|含 `characters` 和 `models`。前者是逐笔角色，后者是结构表。部件引用也要有模型。|
|`seeds.jsonl`|已核对的样本字稿。每行遵守通用字稿格式。样本需要对应的笔名和部件信息，每笔必须能还原为有效的单个填充多边形。|

### 结构表

下例给出一个基本部件。`sequence` 的每项依次是笔名、来源部件、该部件内从零计数的笔序。展开后的笔名须与其一致。

```json
{
  "characters": {
    "一": {"count": 1, "sequence": [["横", "一", 0]]}
  },
  "models": {
    "一": {
      "glyph": {
        "type": "basic_component",
        "strokes": [
          {
            "feature": "横",
            "start": [10, 50],
            "curveList": [{"command": "h", "parameterList": [80]}]
          }
        ]
      }
    }
  }
}
```

**注意两个坐标系。** 结构草图用 0 至 100 的局部坐标，纵坐标向下，提供粗略位置。`h`、`v` 是相对横竖位移，`c`、`z` 以六个相对参数描述曲线，`a` 表示圆弧。结构展开时再翻转纵坐标。原墨与成稿则始终使用上文的字形坐标。

合体结构用 `operator` 和 `operandList` 表达，如 `{"operator":"⿰","operandList":["甲","乙"]}`。也支持上下、三分、包围和叠加结构。书写时需交错部件的，可用 `order` 指定各段的 `index` 与 `strokes`。`identity` 与 `derived_component` 通过 `source` 复用模型。具体展开规则见 [skeleton.mjs](../src/songti/js/skeleton.mjs)。

### 哪些字参与计算

`input.json` 是目标字表。`catalog.json` 还可以包含只提供笔画样本的字。文津实验的目标表有 11,062 字，结构表有 11,084 字，额外的 22 字只参与检索。`tier` 的值 1、2、3 分别表示规范字表三级，0 表示表外。分组统计使用目标字表中的字和结构表中的层级。

`count` 保留字表原值。推断和修订以展开后 `sequence` 的长度确定笔画数。验收从独立的笔顺和参考资料核对笔数。如果记录冲突，先查证采用的字形与笔序，再构建资料包。文津表中有 [11 处差异](results.md#笔顺与轨迹来源)。

### 编译后的输入库

`prepare` 将样本转为按码位分开的 `templates/glyphs/`、模板索引、`outline-bank.npz` 和 `stroke-bank.npz`。前者含分类和局部轮廓记录，后者含栅格样本。`structures/` 按码位存放展开后的骨架，工作进程只读取当前用到的字。`training.json` 报告样本数和无法登记的部分轮廓。极少量样本只适合检验接口，不能说明对其他字体的泛化能力。

`checksums.json` 保存包内相对路径及其 SHA-256。读取时核对缺失、增改和包内链接。输入改变时重新构建一个目录。哈希用于查出误改和混版，不能证明资料的出处或授权。

## 可编辑笔画方案

[文津 2.100 修订版](../data/wenjin-2.100/README.md)按字保存在 Git 中。变更需同步检查来源摘要和[数据许可](../data/wenjin-2.100/LICENSE.md)。

`songti transcribe LIBRARY GRAPHICS PLANS` 对每字做一次转写和反向装配，核对逐笔结果。`plans/<hex>.json` 只含 `schema`、`char`、`ink`、`pens`。模式名为 `songti/pen-plan-1`。`ink` 绑定原字路径字符串的 UTF-8 摘要。

笔画按书写顺序排列。每个元素含 `boundary` 和 `track`。例如原字第一对坐标是 `100.0 450.0`，则 `@0` 展开为相同的文本，`@0c` 展开为 `100 450`。二次、三次曲线的控制点也参与编号。切分出来的接缝可以直接写坐标。`track` 是有方向的中线。

字稿包含人对笔画归属和中线的选择。换字体或原始路径变化时，旧锚点立即失效。换版后必须重新验收。通用推断不读此目录。

## 独立参考包与对照样本

全量核验需要另备的 `reference/`。生产快照可由 [import_references.py](../tools/import_references.py) 转换。它检查外部资料版本、来源摘要和字数，保留原字副本，不导入生成模板和旧通过结论。

|内容|相对路径与用途|
|---|---|
|原墨、顺序与笔名|`font-inputs/`、`input.json`、`order-reference.json`、`labels.json`|
|规范逐笔位置及印刷层|`order2/vector-aligned/`、`visible-standard.json`、`visible-standard/`，分别保留笔位和各页的可见墨迹|
|跨字体运动证据|`traces.json` 每项含来源名、源行摘要、有向折线及是否按已核对的参考批注改序|
|补充证据|`annex-b.json`、`annex-c.json`、`external/printed/`、`external/printed-components.json`、`external/kage/`|
|独立字形与来源摘要|`external/kai/regular.ttf`、`sources.json`、`checksums.json`。黑体-简由本机提供。|

`controls/` 单独存放 `<group>/glyphs/<hex>.json` 和 `labels.json`。每条标签含 `group`、`char`、`sha256`、`focus`。最后一项列出人工指出的笔号。先把对照稿复制成中性编号的文件，判定保存完毕才读取标签评分。

## 站点资料

三级导出使用候选库中的 `catalog.json`，要求每个规范字含 `tier`、五类笔顺码 `code`、逐笔展开 `sequence` 以及所有引用的部件模型。另需 [Unicode 18.0 的 Unihan 数据](https://www.unicode.org/Public/18.0.0/ucd/Unihan.zip) 中的 `Unihan_IRGSources.txt`。可直接使用原文件，也可以取其中的 `kRSUnicode` 行。原始整卷和字表分级决定收录范围。第一个 `kRSUnicode` 值给出部首号，带撇号的简化形式用 `-0` 后缀保留区别。

`preferred.txt` 是可选的 UTF-8 字符列表，空白分隔可省略。导出器只从该写法能完整展示一次的已验收字中取样。先取通行部件，再取位置变体。同类候选先取偏好列表中的字，再依次比较笔数、级别和码位。这个文件不影响切分、复验、归部或高亮范围。

|单字字段|含义|
|---|---|
|`tier`|规范字表级别，取 1、2、3|
|`radical`|主部首键，例如玉部为 `"96"`|
|`form`|同一部首下的写法条目。只有一种写法时等于部首键，多种写法无法区分时为 `null`|
|`pos`|IDS 运算符加从零起的槽位，或 `self`、`nested`、`fallback`|
|`parts`|按书写顺序列出每笔归属的部件标识|

例如「玩」的结构为 `⿰王元`。`pos` 为 `⿰0`，`parts` 的前四项为「王」，后四项为「元」。高亮时依照 `form` 查找 `components` 中的条目，检查每笔的 `parts[i]` 是否位于该条目的 `ids` 集合。`ids` 存的是可高亮的部件标识。完整 IDS 表达式留在输入结构树中。

## 文津全表用到的资料

这里列出本次本地数据的来源，便于另行复现。只有引擎源码时，不具备这些生产输入。

|用途|来源|
|---|---|
|字表与逐笔规范|[gsc_db.csv](https://github.com/marpalo/gsc_db.csv/tree/0fffe21c0c3271ca3e711b02867c0e373d94d9c9)、对应的 `汉字笔顺表_通用规范汉字8105.tsv`，以及 GF 0023—2020 原版逐笔图|
|目标字体|[文津宋体](https://github.com/takushun-wu/WenJinMincho) 2.100 的 P0、P2、P3 常规字重|
|部件与结构|[汉字拆分](https://chaifen.app/) 的结构数据和本地笔名映射|
|表外笔顺与部件核对|[字体作者笔顺表](https://github.com/takushun-wu/han-ideographs-stroke-order/blob/9fda75e04642ea9aec17afa0434c91b2fd6a90df/order.tsv)、GB/T 25741—2010 附录 B、C|
|直接逐笔对照|[Make Me a Hanzi](https://github.com/skishore/makemeahanzi)、[AnimCJK](https://github.com/parsimonhi/animCJK/tree/5bcfadee2ecdea8f87bea22fef6985017b116191) 的简体、繁体、日文和韩文数据|
|静态结构|macOS 黑体-简与 [霞鹜文楷](https://github.com/lxgw/LxgwWenKai) 1.530|
|补充运动与拆分|[GlyphWiki](https://glyphwiki.org/) 的 KAGE 数据、[BabelStone IDS](https://www.babelstone.co.uk/CJK/IDS.TXT)、[汉字笔顺](https://www.hanzipi.com/) 逐笔资料及已核对的参考批注|

第三方资料和本地审核记录均不随代码发布。结构数据、外部字形、原始字表和衍生图形要分别核对来源、许可和署名要求。构建的数据包请置于 `local/` 下。
