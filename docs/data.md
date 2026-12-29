# 数据格式与来源

**简体中文** · [English](https://github.com/1yx/makemeasongti/blob/engine/docs/data-en.md)

## 公开字稿

[`graphics.txt`](https://github.com/1yx/makemeasongti/blob/main/volume/graphics.txt) 是 UTF-8 JSON Lines，每行一个字。单字也可以写到 [`glyphs/<hex>.json`](https://github.com/1yx/makemeasongti/tree/main/volume/glyphs)。下面是手绘矩形示意，坐标与任何生产字体无关。

```json
{
  "char": "一",
  "strokes": ["M 100 450 L 800 450 L 800 410 L 100 410 Z"],
  "centerline": ["M 106 430 L 794 430"]
}
```

- `char` 是一个 Unicode 标量。文件名用小写十六进制，不带 `U+` 和前导零。保留原始码位，不做兼容归一化。例如「裏」与「裏」分别保存为 [`88cf.json`](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/88cf.json)、[`f9e7.json`](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/f9e7.json)。
- `strokes[i]` 与 `centerline[i]` 成对，数组从 0 开始，问题报告和 web 分支的查阅页从第 1 笔开始计数。中线由一个 `M` 起笔，沿运笔方向使用 `L`、`Q` 或 `C`，保持开放。
- 字形采用 1024 单位坐标，横轴向右，纵轴向上。显示为边长 `s` 的正方形时，屏幕位置为 `(x × s / 1024, (900 − y) × s / 1024)`。
- 轮廓使用绝对路径命令 `M L Q C Z`，每个命令及参数用空白分隔。每段都写命令，不依赖省略写法。每笔按偶奇规则填充，多笔在同一画布上叠加。交叉处可以有多笔共同拥有的真实墨迹。
- 只有上述三个字段属于字稿。版本、修订和验收证据另存，便于把同一份字稿交给独立程序检查。

## 引擎工作稿

`rebuild`、`assemble`、`infer` 和 `revise` 保留 `char`、`strokes`、`medians` 三个字段。`medians[i]` 是按运笔方向排列的二维点列，例如 `[[106, 430], [794, 430]]`。`transcribe` 和 `audit` 读取这种点列稿。复现已有方案时，请直接使用 `rebuild` 的结果，重新采样 SVG 会改变原始采样点。

`centerline` 将点列稿转换为公开格式。`check-centerline` 重新打开两份数据，逐笔核对。`publish` 还会核对原字和笔顺证据。在 `evidence.jsonl` 中，`sha256` 标识验收过的点列稿，`published` 标识公开 SVG 字稿，`centerline` 记录两者的摘要和实测偏移。

## 新字体的最小输入

[make_sample.py](https://github.com/1yx/makemeasongti/blob/engine/examples/make_sample.py) 能写出完整的小型输入。已有字表和字形时，按它的结构替换下面四项，然后运行 `songti prepare SOURCE LIBRARY`。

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

合体结构用 `operator` 和 `operandList` 表达，如 `{"operator":"⿰","operandList":["甲","乙"]}`。也支持上下、三分、包围和叠加结构。书写时需交错部件的，可用 `order` 指定各段的 `index` 与 `strokes`。`identity` 与 `derived_component` 通过 `source` 复用模型。具体展开规则见 [skeleton.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/skeleton.mjs)。

### 哪些字参与计算

`input.json` 是目标字表。`catalog.json` 还可以包含只提供笔画样本的字。文津实验的目标表有 11,062 字，结构表有 11,084 字，额外的 22 字只参与检索。`tier` 的值 1、2、3 分别表示规范字表三级，0 表示表外。分组统计使用目标字表中的字和结构表中的层级。

`count` 保留字表原值。推断和修订以展开后 `sequence` 的长度确定笔画数。验收从独立的笔顺和参考资料核对笔数。如果记录冲突，先查证采用的字形与笔序，再构建资料包。文津表中有 [11 处差异](https://github.com/1yx/makemeasongti/blob/engine/docs/results.md#笔顺与轨迹来源)。

### 编译后的输入库

`prepare` 将样本转为按码位分开的 `templates/glyphs/`、模板索引、`outline-bank.npz` 和 `stroke-bank.npz`。前者含分类和局部轮廓记录，后者含栅格样本。`structures/` 按码位存放展开后的骨架。`training.json` 报告样本数和无法登记的部分轮廓。极少量样本只适合检验接口，不能说明对其他字体的泛化能力。

`checksums.json` 保存包内相对路径及其 SHA-256。读取时核对缺失、增改和包内链接。输入改变时重新构建一个目录。哈希用于查出误改和混版，不能证明资料的出处或授权。

## 可编辑笔画方案

[文津宋体 2.100](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README.md)按字保存在 Git 中。变更需同步检查[来源摘要](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/origin.json)和[数据许可](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/LICENSE.md)。

[公开重建](https://github.com/1yx/makemeasongti/blob/engine/docs/volume.md#从公开资料重建)只需上文的 `input.json` 和 `font-inputs/` 两项输入。`count` 保留 CSV 原始笔画数，`official` 留为 `null`。装配时以方案中的笔画顺序和数量为准。11 字的原始笔画数与成稿不同，详见[发布摘要](https://github.com/1yx/makemeasongti/blob/main/volume/summary.json)中的 `conflicts`。

`songti transcribe LIBRARY GRAPHICS PLANS` 对每字做一次转写和反向装配，核对逐笔结果。[`plans/<hex>.json`](https://github.com/1yx/makemeasongti/tree/engine/data/wenjin-2.100/plans) 只含 `schema`、`char`、`ink`、`pens`。模式名为 `songti/pen-plan-1`。`ink` 绑定原字路径字符串的 UTF-8 摘要。

笔画按书写顺序排列。每个元素含 `boundary` 和 `track`。例如原字第一对坐标是 `100.0 450.0`，则 `@0` 展开为相同的文本，`@0c` 展开为 `100 450`。二次、三次曲线的控制点也参与编号。切分出来的接缝可以直接写坐标。`track` 是有方向的中线。

字稿包含人对笔画归属和中线的选择。换字体或原始路径变化时，原有锚点立即失效。换版后必须重新验收。通用推断不读此目录。

## 独立证据

验收将落盘的笔画与原字墨迹、规范逐笔图和独立轨迹对照。盲测先保存逐笔结论，再揭示人工标签并统计命中情况。结果见[验证报告](https://github.com/1yx/makemeasongti/blob/engine/docs/results.md)。

## 文津全表用到的资料

|用途|来源|
|---|---|
|字表与逐笔规范|[gsc_db.csv](https://github.com/marpalo/gsc_db.csv/tree/0fffe21c0c3271ca3e711b02867c0e373d94d9c9)、对应的 `汉字笔顺表_通用规范汉字8105.tsv`，以及 GF 0023—2020 原版逐笔图|
|目标字体|[文津宋体](https://github.com/takushun-wu/WenJinMincho) 2.100 的 WenJinMinchoP0-Regular.ttf|
|部件与结构|[汉字拆分](https://chaifen.app/) 的结构数据和本地笔名映射|
|表外笔顺与部件核对|[字体作者笔顺表](https://github.com/takushun-wu/han-ideographs-stroke-order/blob/9fda75e04642ea9aec17afa0434c91b2fd6a90df/order.tsv)、GB/T 25741—2010 附录 B、C|
|直接逐笔对照|[Make Me a Hanzi](https://github.com/skishore/makemeahanzi)、[AnimCJK](https://github.com/parsimonhi/animCJK/tree/5bcfadee2ecdea8f87bea22fef6985017b116191) 的简体、繁体、日文和韩文数据|
|静态结构|macOS 黑体-简与 [霞鹜文楷](https://github.com/lxgw/LxgwWenKai) 1.530|
|补充运动与拆分|[GlyphWiki](https://glyphwiki.org/) 的 KAGE 数据、[BabelStone IDS](https://www.babelstone.co.uk/CJK/IDS.TXT)、[汉字笔顺](https://www.hanzipi.com/) 逐笔资料及已核对的参考批注|

第三方资料和本地审核记录均不随代码发布。结构数据、外部字形、原始字表和衍生图形要分别核对来源、许可和署名要求。
