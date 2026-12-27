# Songti stroke extraction engine

[简体中文](https://github.com/1yx/makemeasongti/blob/engine/README.md) · **English**

The engine turns the filled outline of a Songti character into an ordered set of SVG paths and a directed centerline for every stroke. Following the points in each centerline reproduces the motion from pen down to pen up.

[Algorithm and code map](https://github.com/1yx/makemeasongti/blob/engine/docs/algorithm-en.md) · [Data formats](https://github.com/1yx/makemeasongti/blob/engine/docs/data-en.md) · [Full run guide](https://github.com/1yx/makemeasongti/blob/engine/docs/volume-en.md) · [Verification report](https://github.com/1yx/makemeasongti/blob/engine/docs/results-en.md) · [Contributing](https://github.com/1yx/makemeasongti/blob/engine/CONTRIBUTING-en.md)

## Demo

Run the commands at the repository root with Python 3.11 or newer, uv and Node.js. [`uv.lock`](https://github.com/1yx/makemeasongti/blob/engine/uv.lock) pins Python dependencies. The example uses hand-drawn rectangles and needs neither a font download nor a browser to compute the measurements.

```sh
uv sync --locked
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
- **Rebuild an edition.** `transcribe` converts finished drawings into editable plans. `assemble` resolves the plans against anchors on the original glyphs. Plans store cuts, stroke order and directed paths. They are edition data.
- **Verify and export.** `audit` measures ink in a browser and checks stroke ownership, paths, order and direction. `regress` counts false rejections, false acceptances and exact stroke detections on blinded cases. `publish` writes a local edition only after the entire list passes with matching evidence. `stats` summarizes passed, pending and missing characters by tier and reference source. `compare` contrasts two audits down to the stroke number. `check` verifies the integrity of a copy.

The [main branch](https://github.com/1yx/makemeasongti/blob/main/README-en.md) holds the [published drawings](https://github.com/1yx/makemeasongti/tree/main/volume). The [web branch](https://github.com/1yx/makemeasongti/blob/web/README-en.md) provides an Astro explorer.

With the original Wenjin Mincho outlines and the reviewed plans, **11,062 characters and 133,685 strokes** were reconstructed and passed independent verification. This measures reproducibility of the edition.

With the target’s own sample excluded, general inference generated candidates for all 11,062 characters. After automatic geometric revision, **10,549 passed and 513 remained pending**. The standard list accounted for 7,882 passes out of 8,105. See the [report](https://github.com/1yx/makemeasongti/blob/engine/docs/results-en.md) for the stages and limitations.

Once the [local inputs](https://github.com/1yx/makemeasongti/blob/engine/docs/volume-en.md) are ready, run the reconstruction and inference experiments separately.

```sh
uv run --no-sync python tools/reproduce.py local build/edition-run -j 2
uv run --no-sync python tools/evaluate.py local build/search-run -j 3
```

## Tests

```sh
uv run --no-sync python -m unittest discover -s tests
node --test tests/*.test.mjs
uv run --no-sync songti --help
```

The four-way comparison was verified on macOS with Heiti SC. It requires the pinned Playwright version, Chromium and an independent reference pack. See the [run guide](https://github.com/1yx/makemeasongti/blob/engine/docs/volume-en.md).

## Repository contents

This branch includes [source](https://github.com/1yx/makemeasongti/tree/engine/src/songti), [tests](https://github.com/1yx/makemeasongti/tree/engine/tests), [tools](https://github.com/1yx/makemeasongti/tree/engine/tools), [documentation](https://github.com/1yx/makemeasongti/tree/engine/docs), [hand-drawn examples](https://github.com/1yx/makemeasongti/tree/engine/examples) and [11,062 Wenjin 2.100 stroke plans](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README-en.md). The Python wheel excludes the plans. Bring your own authorized source fonts, character lists, stroke diagrams, standards, training examples and review labels for the full run. The small demo and tests work with the code alone.

## License and attribution

The engine code uses the [MIT License](https://github.com/1yx/makemeasongti/blob/engine/LICENSE). The original contributions to the plans that this project can license are available under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See the [separate data license](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/LICENSE-en.md) and [credit examples](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README-en.md#attribution). Credit [Make Me a Songti](https://chinese-typing-practice.com/projects/makemeasongti) when citing the data.

Check the applicable upstream terms before distributing fonts, reference material or graphics derived from them. The [data guide](https://github.com/1yx/makemeasongti/blob/engine/docs/data-en.md) identifies the sources and their roles.
