# Data formats and sources

[简体中文](https://github.com/1yx/makemeasongti/blob/engine/docs/data.md) · **English**

## Published drawings

[graphics.txt](https://github.com/1yx/makemeasongti/blob/main/volume/graphics.txt) is a UTF-8 JSON Lines file with one drawing per line. The same records are available as [individual JSON files](https://github.com/1yx/makemeasongti/tree/main/volume/glyphs). This example uses hand-drawn rectangles independent of any production font.

```json
{
  "char": "一",
  "strokes": ["M 100 450 L 800 450 L 800 410 L 100 410 Z"],
  "centerline": ["M 106 430 L 794 430"]
}
```

- `char` holds one Unicode scalar. Filenames use lowercase hexadecimal without a prefix or leading zeros. Preserve the code point without compatibility normalization. 裏 and 裏 are [88cf.json](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/88cf.json) and [f9e7.json](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/f9e7.json), respectively.
- Each `strokes[i]` corresponds to `centerline[i]`. Arrays are zero-based. Reports and the [explorer](https://chinese-typing-practice.com/projects/makemeasongti/explorer/) number strokes from one. Each centerline begins with a single `M` and continues in writing order with `L`, `Q` or `C`. It stays open.
- The square is 1,024 units wide. The horizontal axis points right and the vertical axis points up. To display in a square of side `s`, map each point to `(x × s / 1024, (900 − y) × s / 1024)`.
- Outlines use absolute `M L Q C Z` commands with whitespace between operators and parameters. Repeat the command for each segment. Fill each stroke with the even-odd rule and overlay all strokes on one canvas. Strokes can share ink at a crossing.
- Store only these three fields in the drawing. Separate version, revision and verification records let an independent program inspect the same drawing.

## Engine working drawings

`rebuild`, `assemble`, `infer` and `revise` store `char`, `strokes` and `medians`. Each `medians[i]` is a list of points in writing order, such as `[[106, 430], [794, 430]]`. Both `transcribe` and `audit` read these working drawings. Reproduce the original samples with `rebuild`. Sampling a published SVG path again changes the points.

`centerline` converts the working drawings to the public format. `check-centerline` reopens both sets and compares them stroke by stroke. `publish` also checks the original ink and stroke order evidence. In `evidence.jsonl`, `sha256` identifies the inspected point drawing, `published` identifies the public SVG drawing, and `centerline` records both digests and the measured deviation.

## Minimum inputs for a new typeface

[make_sample.py](https://github.com/1yx/makemeasongti/blob/engine/examples/make_sample.py) writes a complete small example. Replace the four inputs below and run `songti prepare SOURCE LIBRARY`.

| Relative path | Contents |
| --- | --- |
| `input.json` | Ordered object keyed by character. Each entry carries `count` and `official`, the stroke code as a string or `null` if unknown. Key order sets selection and export order. |
| `font-inputs/<hex>.json` | `char` and the SVG `path` for the whole glyph, optionally `font_sha256`. Every target needs an outline. |
| `catalog.json` | `characters` describes stroke roles. `models` holds structures, including models for every referenced component. |
| `seeds.jsonl` | Checked drawings, one per line. Supply matching stroke names and components. Each stroke must resolve to one valid filled polygon. |

### Structural models

Each `sequence` item gives a stroke name, source component and zero-based index within that component. The stroke names after expansion must agree with the list.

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

**Coordinate systems.** Structural sketches use local coordinates from 0 to 100, with y increasing downward. They provide approximate positions. The `h` and `v` commands describe relative horizontal and vertical movements. The `c` and `z` commands use six relative curve parameters and `a` denotes an arc. Expansion flips the vertical axis. Original ink and finished drawings use the upward font coordinates throughout.

A compound model uses `operator` and `operandList`, for example `{"operator":"⿰","operandList":["甲","乙"]}`. The engine also supports vertical, three-part, enclosing and overlapping structures. To interleave components, supply `index` and `strokes` for each segment in `order`. Both `identity` and `derived_component` reuse another model through `source`. See [skeleton.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/skeleton.mjs).

### Target selection

`input.json` defines the target set. The structural catalogue can include additional sample characters. The Wenjin run had 11,062 targets and 11,084 structural entries. Only sample retrieval uses the 22 extra entries. Tiers 1–3 correspond to the official table. Tier 0 denotes characters outside it. Reports group the targets by their catalogue tiers.

Preserve the source `count`. Inference and revision take the length of the expanded `sequence`. Verification checks counts using independent order evidence. Resolve differences by checking the chosen glyph form and order before preparing inputs. The [report](https://github.com/1yx/makemeasongti/blob/engine/docs/results-en.md#stroke-order-and-path-sources) lists 11 differences in the Wenjin edition.

### Compiled library

`prepare` writes per-character samples to `templates/glyphs/`, a template index, `outline-bank.npz` for classification and local contours, and `stroke-bank.npz` for raster examples. The `structures/` directory holds expanded skeletons keyed by code point. The `training.json` report counts samples and outlines that could not be registered. Small samples exercise the interface but give little evidence about generalization.

`checksums.json` stores relative paths and SHA-256 digests. Loading checks for missing, extra or changed files and links in the pack. Rebuild in a fresh directory when inputs change. A digest can identify mixed editions or accidental changes. Provenance and permissions require separate checks.

## Editable stroke plans

The [Wenjin 2.100 edition](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README-en.md) versions each character separately. Review its [provenance](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/origin.json) and [license](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/LICENSE-en.md) when making changes.

The [public rebuild](https://github.com/1yx/makemeasongti/blob/engine/docs/volume-en.md#rebuild-from-public-sources) uses two of the inputs described above, `input.json` and `font-inputs/`. It preserves the original CSV counts and leaves `official` as `null`. The order and number of drawn strokes come from the plans. In 11 records the CSV count differs from the number of strokes. See `conflicts` in the [published summary](https://github.com/1yx/makemeasongti/blob/main/volume/summary.json).

`songti transcribe LIBRARY GRAPHICS PLANS` transcribes and reassembles each glyph to check the result stroke by stroke. A [plan file](https://github.com/1yx/makemeasongti/tree/engine/data/wenjin-2.100/plans) contains only `schema`, `char`, `ink` and `pens`. The schema is `songti/pen-plan-1`. The `ink` digest binds the plan to the original UTF-8 path string.

Each entry in writing order has a `boundary` and a directed `track`. If the first coordinate pair is `100.0 450.0`, then `@0` restores that exact string and `@0c` expands to `100 450`. The numbering includes control points for quadratic and cubic curves. Cut seams can specify explicit coordinates.

Plans encode decisions about ownership and centerlines. Switching fonts or changing the original path invalidates the anchors. Verify the new edition again. General inference does not read the plans.

## Independent evidence

Verification compares the saved strokes against original ink, stroke order diagrams and independent trajectories. Blind review keeps labels separate until after the verdicts have been recorded. See the [verification report](https://github.com/1yx/makemeasongti/blob/engine/docs/results-en.md).

## Sources for the Wenjin edition

| Purpose | Source |
| --- | --- |
| Target list and standard order | [gsc_db.csv](https://github.com/marpalo/gsc_db.csv/tree/0fffe21c0c3271ca3e711b02867c0e373d94d9c9), the corresponding `汉字笔顺表_通用规范汉字8105.tsv` and original [GF 0023–2020 stroke diagrams](https://www.moe.gov.cn/jyb_sjzl/ziliao/A19/202103/W020210318300204215237.pdf) |
| Typeface | [Wenjin Mincho](https://github.com/takushun-wu/WenJinMincho) 2.100, WenJinMinchoP0-Regular.ttf |
| Structure and components | [Chaifen](https://chaifen.app/) and a local stroke-name mapping |
| Additional order and component checks | [The type designer’s order table](https://github.com/takushun-wu/han-ideographs-stroke-order/blob/9fda75e04642ea9aec17afa0434c91b2fd6a90df/order.tsv) and GB/T 25741–2010, annexes B and C |
| Cross-typeface comparison | [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) and [AnimCJK](https://github.com/parsimonhi/animCJK/tree/5bcfadee2ecdea8f87bea22fef6985017b116191) datasets for simplified and traditional Chinese, Japanese and Korean |
| Static comparison | macOS Heiti SC and [LXGW WenKai](https://github.com/lxgw/LxgwWenKai) 1.530 |
| Additional motion and decomposition | [GlyphWiki](https://glyphwiki.org/) KAGE data, [BabelStone IDS](https://www.babelstone.co.uk/CJK/IDS.TXT), [Hanzipi](https://www.hanzipi.com/) stroke animations and checked annotations |

External data and private review records are excluded. Check the provenance, licenses and credit conditions for each structure dataset, font, list and derived graphic.
