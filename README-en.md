# Make Me a Songti

[简体中文](https://github.com/1yx/makemeasongti/blob/main/README.md) · **English**

[![npm version](https://img.shields.io/npm/v/makemeasongti.svg)](https://www.npmjs.com/package/makemeasongti)

**11,062 Chinese characters, 133,685 strokes.** The dataset covers all **8,105 characters** in the Table of General Standard Chinese Characters. Each stroke pairs an SVG outline with a directed centerline. Use them for stroke order animations, tracing exercises or type analysis. The drawings are based on Wenjin Mincho 2.100, a Songti (宋体) typeface.

[Explore the data](https://chinese-typing-practice.com/projects/makemeasongti/explorer/) · [Stroke player](#animate-the-strokes-in-svg) · [Project overview](https://chinese-typing-practice.com/projects/makemeasongti) · [One character in JSON](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/5b8b.json) · [Downloads](https://github.com/1yx/makemeasongti/releases) · [Attribution](https://github.com/1yx/makemeasongti/blob/main/README-en.md#use-and-attribution)

[![The full character 宋, its seven individual stroke outlines, and their directed centerlines. Dots mark the starting points and arrows show direction.](https://github.com/1yx/makemeasongti/blob/main/assets/songti-strokes.png?raw=true)](https://chinese-typing-practice.com/projects/makemeasongti/explorer/#宋)

For each stroke in 宋, `strokes[i]` holds the outline and `centerline[i]` traces the same stroke from start to finish. Select the illustration to inspect each stroke.

The stroke data is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See the [data license and attribution guide](https://github.com/1yx/makemeasongti/blob/main/LICENSE-en.md) for the scope of the license and third-party notices.

> **Upgrading from 1.x**  Version 2.0.1 replaces `medians` with `centerline: string[]` and removes the `Point` type. Use `centerline[i]` as an SVG path’s `d` attribute. For a custom player, call `strokeMotion(new Path2D(glyph.strokes[i]), glyph.centerline[i])`. If your app still requires point arrays, pin [1.0.3](https://github.com/1yx/makemeasongti/releases/tag/v1.0.3).

## Quick start

The [npm package](https://www.npmjs.com/package/makemeasongti) supports Node.js 18+, ES modules, CommonJS and TypeScript.

```sh
npm install makemeasongti@2.0.1
```

In a Node.js ES module, load a single character.

```js
import { getCharacter } from 'makemeasongti'

const glyph = await getCharacter('宋')
console.log(glyph?.strokes.length) // 7
console.log(glyph?.centerline[0])  // First stroke, from pen down to pen up
```

The [Node.js entry point](https://github.com/1yx/makemeasongti/blob/main/index.js) reads only the requested file by default. Pass exactly one Unicode character. Missing or invalid input returns `undefined`. You can also load [`require('makemeasongti/glyphs/86ef.json')`](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/86ef.json) or [`require('makemeasongti/catalogue.json')`](https://github.com/1yx/makemeasongti/blob/main/volume/catalogue.json). Filenames use lowercase hexadecimal Unicode code points, including characters outside the Basic Multilingual Plane.

### In the browser

When bundling the [browser entry point](https://github.com/1yx/makemeasongti/blob/main/browser.mjs), pass the absolute URL of a glyph directory. Pin the CDN URL to the same version as the player. For a GitHub release archive, you can also host the glyph files yourself as described below.

```js
import { getCharacter } from 'makemeasongti'

const directory = 'https://cdn.jsdelivr.net/npm/makemeasongti@2.0.1/volume/glyphs/'
const glyph = await getCharacter('𬉼', directory) // Requests 2c27c.json
```

To serve the files yourself, copy [`volume/glyphs/`](https://github.com/1yx/makemeasongti/tree/main/volume/glyphs) into your static assets and pass the directory URL, for example `new URL('/glyphs/', location.origin).href`. A 404 response returns `undefined`. Other request errors are thrown.

### Animate the strokes in SVG

Use `makemeasongti/animation` to play a whole character or loop a single stroke. [Preview the stroke order](https://chinese-typing-practice.com/projects/makemeasongti/explorer/) or install this version directly from GitHub Releases.

```sh
npm install https://github.com/1yx/makemeasongti/releases/download/v2.0.1/makemeasongti-2.0.1.tgz
```

Add `<svg id="songti" width="240" height="240" aria-label="宋"></svg>` to the page and use a bundler that supports JSON imports.

```js
import { createStrokePlayer } from 'makemeasongti/animation'
import song from 'makemeasongti/glyphs/5b8b.json'

const svg = document.querySelector('#songti')
const player = createStrokePlayer(svg, song)

// Call this on a thumbnail click. Indices start at zero.
function toggleStroke(i) {
  player.select(player.selected === i ? null : i)
}
```

The [player](https://github.com/1yx/makemeasongti/blob/main/animation.mjs) reveals each outline along its original directed centerline, including the tips and hooks beyond the endpoints. It leaves the data unchanged. Playback loops automatically unless the browser requests reduced motion.

Pass `{ color: i => colors[i] }` to supply one color per stroke. A selected stroke keeps its original index and repeats until you select it again. Use `player.pause()` and `player.play()` to control playback, `player.seek(2, 0.5)` to pause halfway through the third stroke, and `player.destroy()` on unmount. See the [TypeScript declarations](https://github.com/1yx/makemeasongti/blob/main/animation.d.mts).

The player uses [stroke-motion.mjs](https://github.com/1yx/makemeasongti/blob/main/stroke-motion.mjs). The package includes its [MIT license notice](https://github.com/1yx/makemeasongti/blob/main/licenses/makemeasongti-web-MIT.txt).

### TypeScript

The [type declarations](https://github.com/1yx/makemeasongti/blob/main/index.d.ts) export `Glyph`, `CatalogueEntry`, `Catalogue` and `Summary`. With `NodeNext` or `Bundler` module resolution, the [individual files](https://github.com/1yx/makemeasongti/blob/main/types/glyph.d.ts), [catalogue](https://github.com/1yx/makemeasongti/blob/main/types/catalogue.d.ts) and [summary](https://github.com/1yx/makemeasongti/blob/main/types/summary.d.ts) also have typed JSON imports.

```ts
import { getCharacter, type Glyph } from 'makemeasongti'

const glyph: Glyph | undefined = await getCharacter('蛯')
const path: string | undefined = glyph?.centerline[0]
```

### Working with gsc-db

Join [gsc-db](https://www.npmjs.com/package/gsc-db) by the exact character. For 11 characters outside the standard list, the table and the published outlines count strokes differently. For instance, 䌷 has 11 strokes in the table and 8 in this edition. For playback, use `glyph.strokes.length`. The full list is in [`require('makemeasongti/summary.json').conflicts`](https://github.com/1yx/makemeasongti/blob/main/volume/summary.json).

## Data files

- [`volume/graphics.txt`](https://github.com/1yx/makemeasongti/blob/main/volume/graphics.txt) contains one JSON object per line. Each record has exactly three fields. `char` holds the character. `strokes` and `centerline` are arrays of SVG path strings in writing order. Matching indices refer to the same stroke.
- [`glyphs/`](https://github.com/1yx/makemeasongti/tree/main/volume/glyphs) contains one JSON file per code point. Compare the [published drawing of 蛯](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/86ef.json) with its [editable stroke plan](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/plans/86ef.json).
- [`catalogue.json`](https://github.com/1yx/makemeasongti/blob/main/volume/catalogue.json) indexes the characters. [`summary.json`](https://github.com/1yx/makemeasongti/blob/main/volume/summary.json) lists totals and stroke-count differences. [`evidence.jsonl`](https://github.com/1yx/makemeasongti/blob/main/volume/evidence.jsonl) records the verification evidence for each character. [`checksums.json`](https://github.com/1yx/makemeasongti/blob/main/volume/checksums.json) identifies the files in the edition.

Each centerline is an open path. It starts with `M` and follows the writing direction using straight lines (`L`), quadratic Bézier curves (`Q`) or cubic Bézier curves (`C`). For 一, `centerline[0]` is `"M 55 425 L 978 425"`. Here is the complete SVG for that centerline.

```html
<svg viewBox="0 0 1024 1024" width="100" height="100" aria-label="一">
  <path transform="translate(0 900) scale(1 -1)" d="M 55 425 L 978 425"
        fill="none" stroke="currentColor" stroke-width="16" />
</svg>
```

Coordinates use a 1,024-unit square with positive x to the right and positive y upward. For a square of side `s`, convert to screen coordinates with `(x * s / 1024, (900 - y) * s / 1024)`.

## Acknowledgments and comparison

The name honors [Shaunak Kishore](https://github.com/skishore) and everyone who contributed to [Make Me a Hanzi](https://github.com/skishore/makemeahanzi). Their work inspired us to pair each stroke outline with a directed centerline in writing order. We segmented the Wenjin Mincho outlines and computed new centerlines, using Make Me a Hanzi’s regular-script trajectories to help verify stroke order and direction.

| Graphics data | Make Me a Hanzi | Make Me a Songti |
| --- | ---: | ---: |
| Typeface | Arphic Kaiti | Wenjin Mincho |
| Characters | 9,574 | 11,062 |
| Strokes | 112,617 | 133,685 |
| Tier 1 (3,500) | 3,500 | 3,500 |
| Tier 2 (3,000) | 2,871 | 3,000 |
| Tier 3 (1,605) | 495 | 1,605 |
| **General Standard Chinese Characters** | **6,866 / 8,105 (84.71%)** | **8,105 / 8,105 (100%)** |

Counts come from [Make Me a Hanzi’s graphics file](https://github.com/skishore/makemeahanzi/blob/bddc96d41bef78427ed0e034e9f7e31d71fd1b92/graphics.txt) and [this edition](https://github.com/1yx/makemeasongti/blob/main/volume/graphics.txt). Coverage measures character presence. The [verification report](https://github.com/1yx/makemeasongti/blob/engine/docs/results-en.md) evaluates general inference and reconstruction from reviewed plans separately.

## Character coverage

The first 8,105 entries follow the official order of the Table of General Standard Chinese Characters (通用规范汉字表). Its three tiers contain 3,500, 3,000 and 1,605 characters.

Another 2,957 entries, with identifiers above 10,000, follow [Jun Da’s modern Chinese frequency ranking](https://lingua.mtsu.edu/chinese-computing/statistics/char/list.php?Which=MO). Together the two groups cover the [hanziDB.org frequency list](http://hanzidb.org/character-list/by-frequency).

## Typeface

[Wenjin Mincho](https://github.com/takushun-wu/WenJinMincho), released under the [SIL Open Font License 1.1](https://github.com/1yx/makemeasongti/blob/main/licenses/wenjin-OFL-1.1.md), covers the entire standard list and generally follows mainland Chinese forms.

[Han unification](https://unicode.org/faq/han_cjk.html) allows regional typefaces to draw the same Unicode character differently. Compare the inner box at the top of 骨 or the strokes at the bottom of 令.

[![Wenjin Mincho above and Japanese Mincho below for 直, 骨, 令, 具, 角 and 真](https://github.com/1yx/makemeasongti/blob/main/assets/han-glyph-comparison.png?raw=true)](https://github.com/1yx/makemeasongti/blob/main/assets/han-glyph-comparison.png)

Special thanks to [Takushun Wu](https://github.com/takushun-wu), creator of Wenjin Mincho, and to all its contributors. The care you put into refining and maintaining this open-source typeface lets us show the standard mainland Chinese form of every character in the *Table of General Standard Chinese Characters*, one stroke at a time.

## Explorer and engine

The [dataset explorer](https://chinese-typing-practice.com/projects/makemeasongti/explorer/) plays whole characters or individual strokes and lets you inspect and save JSON, SVG and centerlines. The [web branch](https://github.com/1yx/makemeasongti/tree/web) contains the source for the static viewer. The [engine branch](https://github.com/1yx/makemeasongti/tree/engine) contains the [algorithm](https://github.com/1yx/makemeasongti/blob/engine/docs/algorithm-en.md), [editable plans](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README-en.md) and [reproduction guide](https://github.com/1yx/makemeasongti/blob/engine/docs/volume-en.md). To verify a complete copy, keep [`volume/`](https://github.com/1yx/makemeasongti/tree/main/volume) intact and run the engine’s [`songti check`](https://github.com/1yx/makemeasongti/blob/engine/src/songti/volume.py) command.

### Recheck stroke boundaries

With the [engine environment and local inputs](https://github.com/1yx/makemeasongti/blob/engine/docs/volume-en.md) ready, run [review-volume.py](https://github.com/1yx/makemeasongti/blob/main/scripts/review-volume.py) from the root of this branch. The script recovers the original samples from the matching stroke plans and checks their digests before reviewing the junctions in 袴 and 神.

```sh
python scripts/review-volume.py /path/to/local /path/to/new-report \
  --edition /path/to/engine/data/wenjin-2.100 --chars 袴神 --passes stepped-caps
```

Omit `--chars` to check the full dataset or `--passes` to use all default revisions. The engine saves its candidates first, then independently inspects both sets of drawings. See `before/results.json` and `after/results.json` for stroke numbers and `comparison/summary.json` for totals. The script leaves `volume/` untouched.

### Build the npm package

From the repository root, run `npm ci`, `npm test`, `npm run test:types` and `npm pack`. The [prepack check](https://github.com/1yx/makemeasongti/blob/main/scripts/check-volume.js) checks the SHA-256 digests of the glyphs, combined JSON Lines file, catalogue, summary and verification records. Each glyph must match the drawing that passed independent inspection. The npm package includes the per-character files, index, summary, reader, SVG player, types and notices. The repository and the GitHub release archive also provide the combined JSON Lines file, verification evidence and checksums.

## Feedback

To [report a problem](https://github.com/1yx/makemeasongti/issues), include the character, stroke number and what you expected to see. A screenshot or reference for the correct stroke order helps us check the outline, centerline and writing direction.

## Citing the dataset

Use the authors, version and project URL in [CITATION.cff](https://github.com/1yx/makemeasongti/blob/main/CITATION.cff) for research citations. Record the [release](https://github.com/1yx/makemeasongti/releases) you used so others can reproduce your results.

## Use and attribution

Chinese character stroke data by [Make Me a Songti](https://chinese-typing-practice.com/projects/makemeasongti), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

**If you use this dataset on a website, in an app, or in another publicly available work, please credit Make Me a Songti and, where reasonably practicable, include a link to the project.**

**Markdown**

```markdown
Chinese character stroke data by [Make Me a Songti](https://chinese-typing-practice.com/projects/makemeasongti), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
```

**HTML**

```html
Chinese character stroke data by
<a href="https://chinese-typing-practice.com/projects/makemeasongti">Make Me a Songti</a>,
licensed under
<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.
```

Read the [data license and credits](https://github.com/1yx/makemeasongti/blob/main/LICENSE-en.md) for the original typeface and other third-party materials. Keep applicable copyright and source notices. Describe your changes and preserve existing modification notices. Adapt the attribution to your medium as appropriate.
