# Songti stroke extraction engine

[简体中文](https://github.com/1yx/makemeasongti/blob/engine/README.md) · **English**

The engine turns the filled outline of a Songti character into an ordered set of SVG paths and a directed centerline for every stroke. Following the points in each centerline reproduces the motion from pen down to pen up.

[Algorithm and code map](https://github.com/1yx/makemeasongti/blob/engine/docs/algorithm-en.md) · [Data formats](https://github.com/1yx/makemeasongti/blob/engine/docs/data-en.md) · [Working with drawings](https://github.com/1yx/makemeasongti/blob/engine/docs/volume-en.md) · [Verification report](https://github.com/1yx/makemeasongti/blob/engine/docs/results-en.md) · [Contributing](https://github.com/1yx/makemeasongti/blob/engine/CONTRIBUTING-en.md)

## Rebuild the Wenjin drawings

With Python 3.11 or later and uv, run this command from the root of an `engine` checkout to reconstruct the source points and outlines for **11,062 characters and 133,685 strokes**.

```sh
uv run --frozen songti rebuild data/wenjin-2.100 build/wenjin --download
```

The command downloads Wenjin Mincho 2.100 P0 and `gsc_db.csv` from [pinned public sources](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/sources.json) and applies the [versioned stroke plans](https://github.com/1yx/makemeasongti/tree/engine/data/wenjin-2.100/plans). It runs with this branch alone, without Node.js or a browser.

Open `build/wenjin/drawings/glyphs/88b4.json` for 袴 or read `build/wenjin/drawings/graphics.txt` for all characters. The command checks the SHA-256 digest of the entire file. See [offline builds, input generation and verification scope](https://github.com/1yx/makemeasongti/blob/engine/docs/volume-en.md#rebuild-from-public-sources).

## Build the 2.0.1 SVG drawings

Published glyphs have three fields, `char`, `strokes` and `centerline`. Each `centerline[i]` is an open SVG path for the corresponding `strokes[i]`. The engine keeps the original point arrays (`medians`) in the working drawings for comparison. Generate the SVG records, then read them back for an independent check.

```sh
uv run --frozen songti centerline build/wenjin/drawings/graphics.txt build/centerline -j 6
uv run --frozen songti check-centerline build/wenjin/drawings/graphics.txt build/centerline -j 6
```

Open `build/centerline/graphics.txt` for the entire set or `build/centerline/glyphs/9a6c.json` for 马. To work with a subset, append the same `--chars 马女妈` to both commands. Use a fresh output directory each time.

Each open path starts with `M` and follows the writing direction with straight lines (`L`), quadratic curves (`Q`) and cubic curves (`C`). Set the SVG path’s `d` to `centerline[i]`, set `fill="none"` and choose a `stroke`. Centerlines share the outlines’ 1024-unit coordinate system. Put both in the same SVG group with `transform="translate(0 900) scale(1 -1)"`.

The fitter preserves endpoints and sharp corners. If a chord between two samples clips a concave edge, the exporter tries a small inward bend between them. The separate check compares both saved representations with the original. It checks direction, containment, self-intersections and the maximum separation at equal fractions of the distance traveled. The check allows up to 0.2 px of drift in a 100 px square. On failure the command exits with a nonzero status and reports affected stroke numbers in `issues`. These checks cover the new paths. The original stroke segmentation and order still require the separate `audit` step.

## Demo

Run the commands at the repository root with Python 3.11 or newer, uv and Node.js. [`uv.lock`](https://github.com/1yx/makemeasongti/blob/engine/uv.lock) pins Python dependencies. The example uses hand-drawn rectangles and needs neither a font download nor a browser to compute the measurements.

```sh
uv sync --frozen
uv run --no-sync python examples/make_sample.py build/sample
uv run --no-sync songti prepare build/sample build/mini
uv run --no-sync songti infer build/mini build/demo --chars 十 -j 1
uv run --no-sync python examples/measure_sample.py build/sample build/demo --html build/direction.html
```

The [sample generator](https://github.com/1yx/makemeasongti/blob/engine/examples/make_sample.py) draws three crosses of slightly different dimensions. For the target 十, the engine sees the whole glyph, the horizontal and vertical stroke labels, and their approximate positions. The library contains no pre-segmented strokes for that target. Inspect the two outlines and two centerlines in `build/demo/glyphs/5341.json`.

Open `build/direction.html` in a browser to play two versions side by side using this [offline example](https://github.com/1yx/makemeasongti/blob/engine/examples/direction.html). Drag the slider over the first stroke. The [measurement script](https://github.com/1yx/makemeasongti/blob/engine/examples/measure_sample.py) temporarily reverses the first centerline while preserving the geometry. Both drawings have `[0, 0]` missing and excess pixels, but the second reports a direction conflict on stroke 1. The original drawing stays intact. Omit `--html build/direction.html` for terminal output only. Full verification also requires external stroke evidence and browser measurements.

Use unused paths when creating a library or writing the demo page. You can resume `infer` with the same data, code, policy and selection. To repeat the demo, start at `infer` and choose a new HTML filename or omit the HTML option.

## Inputs and verification

- **Infer from a whole glyph.** `prepare` compiles the original outline, component skeletons and available stroke samples. `infer` excludes the target’s own template. `revise` writes geometric proposals to a new directory.
- **Rebuild an edition.** `transcribe` converts point drawings into editable plans. `assemble` resolves the plans against anchors on the original glyphs. Plans store cuts, stroke order and directed paths. They are edition data.
- **Verify and export.** `audit` measures ink in a browser and checks stroke ownership, paths, order and direction. `regress` counts false rejections, false acceptances and exact stroke detections on blinded cases. `publish` verifies the evidence for the full list, converts the paths and writes the local edition after an independent SVG check. `stats` summarizes passed, pending and missing characters by tier and reference source. `compare` contrasts two audits down to the stroke number. `check` verifies the integrity of a copy.

The [main branch](https://github.com/1yx/makemeasongti/blob/main/README-en.md) holds the [published drawings](https://github.com/1yx/makemeasongti/tree/main/volume). The [web branch](https://github.com/1yx/makemeasongti/blob/web/README-en.md) provides an Astro explorer.

With the original Wenjin Mincho outlines and the reviewed plans, **11,062 characters and 133,685 strokes** were reconstructed and passed independent verification. This measures reproducibility of the edition.

With the target’s own sample excluded, general inference generated candidates for all 11,062 characters. After automatic geometric revision, **10,556 passed and 506 remained pending**. The standard list accounted for 7,888 passes out of 8,105. See the [report](https://github.com/1yx/makemeasongti/blob/engine/docs/results-en.md) for the stages and limitations.

To try the revision step on the demo or inspect a released drawing, see [Working with drawings](https://github.com/1yx/makemeasongti/blob/engine/docs/volume-en.md).

## Tests

```sh
uv run --no-sync python -m unittest discover -s tests
node --test tests/*.test.mjs
uv run --no-sync songti --help
```

## Repository contents

This branch includes [source](https://github.com/1yx/makemeasongti/tree/engine/src/songti), [tests](https://github.com/1yx/makemeasongti/tree/engine/tests), [tools](https://github.com/1yx/makemeasongti/tree/engine/tools), [documentation](https://github.com/1yx/makemeasongti/tree/engine/docs), [hand-drawn examples](https://github.com/1yx/makemeasongti/tree/engine/examples) and [11,062 Wenjin 2.100 stroke plans](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README-en.md). The Python wheel excludes the plans. The demo and tests run with the source checkout. Find the finished drawings in [main](https://github.com/1yx/makemeasongti/tree/main/volume).

## License and attribution

The engine code uses the [MIT License](https://github.com/1yx/makemeasongti/blob/engine/LICENSE). The original contributions to the plans that this project can license are available under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See the [separate data license](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/LICENSE-en.md) and [credit examples](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README-en.md#attribution). Credit [Make Me a Songti](https://chinese-typing-practice.com/projects/makemeasongti) when citing the data.

Check the applicable upstream terms before distributing fonts, reference material or graphics derived from them. The [data guide](https://github.com/1yx/makemeasongti/blob/engine/docs/data-en.md) identifies the sources and their roles.
