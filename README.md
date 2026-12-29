# Make Me a Songti 宋体逐笔稿

**简体中文** · [English](https://github.com/1yx/makemeasongti/blob/main/README-en.md)

[![npm 版本](https://img.shields.io/npm/v/makemeasongti.svg)](https://www.npmjs.com/package/makemeasongti)

收录 **11,062 字、133,685 笔**，覆盖《通用规范汉字表》全部 **8,105 字**。每一笔都包含 SVG 轮廓和从起笔到收笔的有向中线，可用于笔顺动画、描红练习和字形分析。字形取自文津宋体 2.100 修订版。

[在线查字](https://chinese-typing-practice.com/projects/makemeasongti/explorer/) · [笔顺播放器](#在-svg-中播放笔顺) · [项目介绍](https://chinese-typing-practice.com/projects/makemeasongti) · [单字 JSON](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/5b8b.json) · [下载数据](https://github.com/1yx/makemeasongti/releases) · [使用与署名](https://github.com/1yx/makemeasongti/blob/main/README.md#使用与署名)

[![宋字的整字、七笔 SVG 轮廓与有向中线，圆点表示起笔，箭头表示行笔方向](https://github.com/1yx/makemeasongti/blob/main/assets/songti-strokes.png?raw=true)](https://chinese-typing-practice.com/projects/makemeasongti/explorer/#宋)

从左到右依次为「宋」的整字、逐笔轮廓和有向中线。数组 `strokes[i]` 和 `centerline[i]` 对应同一笔。点击图片可以逐笔查看运笔方向。

逐笔数据采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。许可范围、署名方式和第三方声明见[数据许可与署名](https://github.com/1yx/makemeasongti/blob/main/LICENSE.md)。

> **从 1.x 升级**　2.0.1 将中线改为 `centerline: string[]`，移除了 `medians` 和 `Point` 类型。`centerline[i]` 可直接赋给 SVG `path` 的 `d`。自定义播放器请改用 `strokeMotion(new Path2D(glyph.strokes[i]), glyph.centerline[i])`。仍需点列的项目可固定使用 [1.0.3](https://github.com/1yx/makemeasongti/releases/tag/v1.0.3)。

## 快速上手

[makemeasongti](https://www.npmjs.com/package/makemeasongti) 支持 Node.js 18+、ES Modules、CommonJS 和 TypeScript。以下示例使用 Node.js ES 模块。

```sh
npm install makemeasongti@2.0.1
```

```js
import { getCharacter } from 'makemeasongti'

const glyph = await getCharacter('宋')
console.log(glyph?.strokes.length) // 7
console.log(glyph?.centerline[0])  // 第一笔从起笔到收笔的中线
```

[Node.js 入口](https://github.com/1yx/makemeasongti/blob/main/index.js)默认只读取对应的单字文件。输入须为一个 Unicode 字符，未收录或输入无效时返回 `undefined`。如需直接读取 JSON，可用 [`require('makemeasongti/glyphs/86ef.json')`](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/86ef.json) 和 [`require('makemeasongti/catalogue.json')`](https://github.com/1yx/makemeasongti/blob/main/volume/catalogue.json)。文件名取码位的小写十六进制，扩展区汉字同样适用。

### 在浏览器中使用

可以在打包时引入[浏览器入口](https://github.com/1yx/makemeasongti/blob/main/browser.mjs)，显式传入单字目录的完整网址。请将 CDN 地址中的版本号与播放器保持一致。使用 GitHub 附件时，也可以按下文说明自行托管单字文件。

```js
import { getCharacter } from 'makemeasongti'

const directory = 'https://cdn.jsdelivr.net/npm/makemeasongti@2.0.1/volume/glyphs/'
const glyph = await getCharacter('𬉼', directory) // 请求 2c27c.json
```

也可以将包内的 [`volume/glyphs/`](https://github.com/1yx/makemeasongti/tree/main/volume/glyphs) 复制到自己的静态目录，改用 `new URL('/glyphs/', location.origin).href`。HTTP 404 返回 `undefined`，其他请求错误会抛出异常。

### 在 SVG 中播放笔顺

用 `makemeasongti/animation` 播放整字或循环单笔。[在线查字](https://chinese-typing-practice.com/projects/makemeasongti/explorer/)可以预览笔顺。也可以直接从 GitHub Release 安装这一版。

```sh
npm install https://github.com/1yx/makemeasongti/releases/download/v2.0.1/makemeasongti-2.0.1.tgz
```

在页面放置 `<svg id="songti" width="240" height="240" aria-label="宋"></svg>`，用支持 JSON 导入的打包工具运行以下浏览器代码。

```js
import { createStrokePlayer } from 'makemeasongti/animation'
import song from 'makemeasongti/glyphs/5b8b.json'

const svg = document.querySelector('#songti')
const player = createStrokePlayer(svg, song)

// 缩略图从 0 编号。点击同一笔两次，先单笔循环，再恢复整字循环。
function toggleStroke(i) {
  player.select(player.selected === i ? null : i)
}
```

[播放器](https://github.com/1yx/makemeasongti/blob/main/animation.mjs)按原始中线的方向逐步显露每笔轮廓。起笔处的尖角和收笔处的钩也会按顺序着色，原有轮廓和中线保持不变。默认自动循环，系统开启「减少动态效果」时先显示静态字形。

用 `{ color: i => colors[i] }` 指定每一笔的颜色。单笔循环保留原笔号。`player.pause()` 和 `player.play()` 控制暂停与继续，`player.seek(2, 0.5)` 停在第三笔的一半，卸载时调用 `player.destroy()`。详见[播放器类型声明](https://github.com/1yx/makemeasongti/blob/main/animation.d.mts)。

播放器复用了 [stroke-motion.mjs](https://github.com/1yx/makemeasongti/blob/main/stroke-motion.mjs) 中的动画算法，随包附有 [MIT 许可声明](https://github.com/1yx/makemeasongti/blob/main/licenses/makemeasongti-web-MIT.txt)。

### TypeScript

包内的[类型声明](https://github.com/1yx/makemeasongti/blob/main/index.d.ts)提供 `Glyph`、`CatalogueEntry`、`Catalogue` 和 `Summary` 类型。用 `NodeNext` 或 `Bundler` 解析模块时，[单字 JSON](https://github.com/1yx/makemeasongti/blob/main/types/glyph.d.ts)、[索引](https://github.com/1yx/makemeasongti/blob/main/types/catalogue.d.ts)和[汇总](https://github.com/1yx/makemeasongti/blob/main/types/summary.d.ts)也有对应的类型声明。

```ts
import { getCharacter, type Glyph } from 'makemeasongti'

const glyph: Glyph | undefined = await getCharacter('蛯')
const path: string | undefined = glyph?.centerline[0]
```

### 搭配 gsc-db

和 [gsc-db](https://www.npmjs.com/package/gsc-db) 配合时，请按原始字符关联。两包有 11 个表外字的笔数不同，例如「䌷」在字表中记为 11 笔，成稿实际为 8 笔。逐笔播放以 `glyph.strokes.length` 为准，差异明细见 [`require('makemeasongti/summary.json').conflicts`](https://github.com/1yx/makemeasongti/blob/main/volume/summary.json)。

## 数据文件

- [`volume/graphics.txt`](https://github.com/1yx/makemeasongti/blob/main/volume/graphics.txt) 每行一个 JSON 对象，只含 `char`、`strokes` 和 `centerline`。后两个字段都是按笔顺排列的 SVG 路径字符串数组，相同下标对应同一笔。
- [glyphs](https://github.com/1yx/makemeasongti/tree/main/volume/glyphs) 按 Unicode 码位的小写十六进制分文件，以「蛯」为例，可对照[逐笔成稿](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/86ef.json)和[修订方案](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/plans/86ef.json)。
- [catalogue.json](https://github.com/1yx/makemeasongti/blob/main/volume/catalogue.json) 为字表索引。[summary.json](https://github.com/1yx/makemeasongti/blob/main/volume/summary.json) 列出汇总和笔数差异。[evidence.jsonl](https://github.com/1yx/makemeasongti/blob/main/volume/evidence.jsonl) 记录逐字验收证据，[checksums.json](https://github.com/1yx/makemeasongti/blob/main/volume/checksums.json) 用于校验整卷。

中线从 `M` 起笔，沿书写方向使用 `L`（直线）、`Q`（二次贝塞尔曲线）或 `C`（三次贝塞尔曲线），不闭合。以「一」为例，`centerline[0]` 为 `"M 55 425 L 978 425"`。下面的 SVG 可直接画出这条中线。

```html
<svg viewBox="0 0 1024 1024" width="100" height="100" aria-label="一">
  <path transform="translate(0 900) scale(1 -1)" d="M 55 425 L 978 425"
        fill="none" stroke="currentColor" stroke-width="16" />
</svg>
```

坐标以 1024 为一边，向右、向上为正。在边长 s 的正方形中，屏幕位置为 (x × s / 1024, (900 − y) × s / 1024)。

## 参考项目

项目名称向 [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) 的作者 [Shaunak Kishore](https://github.com/skishore) 和所有贡献者致敬。

受 Make Me a Hanzi 启发，我们把每笔的轮廓和有向中线按笔顺配对。我们从文津宋体的整字轮廓切分笔画、计算中线，并参考 Make Me a Hanzi 的楷体轨迹核对笔顺和运笔方向。

| 对比项 | Make Me a Hanzi | Make Me a Songti |
| --- | ---: | ----: |
| 字形来源 | 文鼎楷体 | 文津宋体 |
| 图形条目数 | 9,574 | 11,062 |
| 笔画总数 | 112,617 | 133,685 |
| 一级字（3,500 字） | 3,500 | 3,500 |
| 二级字（3,000 字） | 2,871 | 3,000 |
| 三级字（1,605 字） | 495 | 1,605 |
| **《通用规范汉字表》覆盖率** | **6,866 / 8,105（84.71%）** | **8,105 / 8,105（100%）** |

统计依据 [Make Me a Hanzi 的 `graphics.txt`](https://github.com/skishore/makemeahanzi/blob/bddc96d41bef78427ed0e034e9f7e31d71fd1b92/graphics.txt) 和 [`volume/graphics.txt`](https://github.com/1yx/makemeasongti/blob/main/volume/graphics.txt)。

覆盖率只统计字表中有图形数据的字数。通用推断和完整修订稿的独立验收结果见[验证报告](https://github.com/1yx/makemeasongti/blob/engine/docs/results.md)。

## 汉字收录

本项目共收录 11,062 字。

包含全部《通用规范汉字表》8,105 个字，并按序号排列，其中一级 3,500 字、二级 3,000 字、三级 1,605 字。

另收录 2,957 个表外字，序号在 10,000 之后，按 [Jun Da](https://lingua.mtsu.edu/chinese-computing/statistics/char/list.php?Which=MO) 的现代汉语字频排名排列。两部分合计覆盖 [hanziDB.org](http://hanzidb.org/character-list/by-frequency) 收录的全部汉字。

## 字体选型

本项目选用[文津宋体](https://github.com/takushun-wu/WenJinMincho)，采用 [SIL OFL 1.1](https://github.com/1yx/makemeasongti/blob/main/licenses/wenjin-OFL-1.1.md) 字体许可。

- 完整覆盖《通用规范汉字表》8,105 字。
- 主要采用中国大陆规范字形（[Unicode 汉字统一原则](https://unicode.org/faq/han_cjk.html)）。

同一个 Unicode 字符在不同地区的字体中可能有不同写法。例如「骨」上部的内框位置和「令」的下部笔形。

[![上行为文津宋体，下行为日文明朝体，依次对比直、骨、令、具、角、真](https://github.com/1yx/makemeasongti/blob/main/assets/han-glyph-comparison.png?raw=true)](https://github.com/1yx/makemeasongti/blob/main/assets/han-glyph-comparison.png)

特别感谢文津宋体的作者 [Takushun Wu](https://github.com/takushun-wu) 和所有贡献者。你们悉心打磨、持续维护这套开源字体，让《通用规范汉字表》中的每一个字都能依照中国大陆的规范字形，一笔一画地呈现出来。

## 查阅页与生成引擎

[数据查阅页](https://chinese-typing-practice.com/projects/makemeasongti/explorer/)可以播放单笔或整字，查看并下载 JSON、SVG 和中线。[web 分支](https://github.com/1yx/makemeasongti/tree/web)提供静态查阅页源码。

[engine 分支](https://github.com/1yx/makemeasongti/tree/engine)提供[通用算法](https://github.com/1yx/makemeasongti/blob/engine/docs/algorithm.md)、[可编辑笔画方案](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README.md)和[复现文档](https://github.com/1yx/makemeasongti/blob/engine/docs/volume.md)。

请保持 [`volume/`](https://github.com/1yx/makemeasongti/tree/main/volume) 目录完整，使用引擎的 [`songti check`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/volume.py) 命令校验该目录。

### 复查笔画切分

按[引擎运行手册](https://github.com/1yx/makemeasongti/blob/engine/docs/volume.md)准备环境和本地资料，在该 Python 环境中从本分支根目录运行 [review-volume.py](https://github.com/1yx/makemeasongti/blob/main/scripts/review-volume.py)。脚本先从对应版本的笔画方案还原原始采样点，核对逐字摘要，再复查「袴」「神」竖笔与斜笔的交界。

```sh
python scripts/review-volume.py /path/to/local /path/to/new-report \
  --edition /path/to/engine/data/wenjin-2.100 --chars 袴神 --passes stepped-caps
```

省略 `--chars` 可检查整卷，省略 `--passes` 则执行全部默认修订。引擎先保存候选稿，再分别对原稿和候选稿做独立验收。新目录中的 `before/results.json` 和 `after/results.json` 列出问题笔号，`comparison/summary.json` 汇总差异。原有 `volume/` 保持不变。

### 本地打包

从仓库根目录依次运行 `npm ci`、`npm test`、`npm run test:types` 和 `npm pack`。[打包前的校验脚本](https://github.com/1yx/makemeasongti/blob/main/scripts/check-volume.js)会核对单字文件、整卷文本、索引、汇总和逐字验收记录的 SHA-256，并确认每个文件都与通过独立验收的成稿一致。包内含逐字文件、字表索引、汇总、读取接口、SVG 播放器、类型声明和许可文件。整卷文本、验收证据和校验文件可从仓库或 GitHub 发布附件获取。

## 反馈

如发现笔画切分、中线、笔顺或运笔方向有误，请在 [Issues](https://github.com/1yx/makemeasongti/issues) 中附上汉字、笔号和预期结果。截图或笔顺参考资料也有助于复核。

## 引用数据集

在论文或研究中引用时，可使用 [CITATION.cff](https://github.com/1yx/makemeasongti/blob/main/CITATION.cff) 中的作者、版本与项目地址。下载 [GitHub 发布版](https://github.com/1yx/makemeasongti/releases) 时，请记录所用版本号，方便他人复现。

## 使用与署名

汉字笔画数据由 [Make Me a Songti](https://chinese-typing-practice.com/projects/makemeasongti) 提供，采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。

**在网站、应用或其他公开作品中使用本数据集时，请注明数据来源和许可条款。**

**Markdown**

```markdown
汉字笔画数据由 [Make Me a Songti](https://chinese-typing-practice.com/projects/makemeasongti) 提供，采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。
```

**HTML**

```html
汉字笔画数据由
<a href="https://chinese-typing-practice.com/projects/makemeasongti">Make Me a Songti</a>
提供，采用
<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>。
```

原字体和其他第三方材料的许可条款见[数据许可与署名](https://github.com/1yx/makemeasongti/blob/main/LICENSE.md)。
