# Working with drawings

[简体中文](https://github.com/1yx/makemeasongti/blob/engine/docs/volume.md) · **English**

## Rebuild from public sources

Use Python 3.11 or later and uv. Choose an output directory that does not yet exist.

```sh
git clone --single-branch --branch engine https://github.com/1yx/makemeasongti.git
cd makemeasongti
uv run --frozen songti rebuild data/wenjin-2.100 build/wenjin --download
```

The [rebuild command](https://github.com/1yx/makemeasongti/blob/engine/src/songti/rebuild.py) reads the [source manifest](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/sources.json) and checks the size and SHA-256 of both downloads. It extracts whole-glyph outlines in CSV order and checks each outline against the plan’s `ink` digest. Then `assemble` resolves anchors and seams while preserving the order of the median points. The complete output appears only after the character count, stroke count and SHA-256 of the complete drawing file match [origin.json](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/origin.json).

| File under `build/wenjin/` | Contents |
| --- | --- |
| `inputs/input.json` | CSV order and source stroke counts. The CSV has no stroke codes, so `official` is `null` |
| `inputs/font-inputs/<hex>.json` | Character, original outline and font digest for `assemble` |
| `drawings/glyphs/<hex>.json` | Ordered SVG outlines and directed medians |
| `drawings/graphics.txt` | UTF-8 JSON Lines in inventory order, one character per line |
| `drawings/summary.json`, `report.json` | Plan digest, counts and input and output digests |

A successful rebuild verifies that the drawings match the recorded edition. Independent review also requires stroke order standards, reference trajectories and browser measurements. This command generates no new verdicts, `evidence.jsonl` or `catalogue.json`. The [published volume](https://github.com/1yx/makemeasongti/tree/main/volume) includes those records.

### Reproduce the published SVG paths

`rebuild` restores the original samples from the plans. Convert those working drawings into the three-field records used in 2.0.1 and check the saved paths.

```sh
uv run --frozen songti centerline build/wenjin/drawings/graphics.txt build/svg -j 6
uv run --frozen songti check-centerline build/wenjin/drawings/graphics.txt build/svg -j 6
```

`build/svg/graphics.txt` should match [the 2.0.1 release](https://github.com/1yx/makemeasongti/blob/v2.0.1/volume/graphics.txt) byte for byte. Its SHA-256 is `3c484bef61439e2fb64ae702f208533afe8d542d65eb7aa65e40dd86782b8a7a`.

### Offline use

Install dependencies in advance with `uv sync --frozen`. Save the [original font](https://raw.githubusercontent.com/takushun-wu/WenJinMincho/8895bdbe76e3a5aa2881a479434c447868bc8144/ttf/WenJinMinchoP0-Regular.ttf) and [original character list](https://raw.githubusercontent.com/marpalo/gsc_db.csv/0fffe21c0c3271ca3e711b02867c0e373d94d9c9/gsc_db.csv) under `build/sources/` without changing any bytes or line endings. Supply the font first, then the CSV.

```sh
uv run --no-sync songti rebuild data/wenjin-2.100 build/offline \
  --files build/sources/WenJinMinchoP0-Regular.ttf build/sources/gsc_db.csv
```

### Generate inputs or try an edit

Reuse `inputs/` from a completed build or append `--inputs-only` to either command to extract outlines and check their anchors. This example uses the inputs to assemble just 袴 and 蛯.

```sh
uv run --frozen songti rebuild data/wenjin-2.100 build/prepare --download --inputs-only
uv run --frozen songti assemble build/prepare/inputs data/wenjin-2.100 build/pair --chars 袴蛯
```

To try an edit, point the second command at a separate copy of the plans. Verify any changed drawings independently.

## Try the revision step

Run the [demo](https://github.com/1yx/makemeasongti/blob/engine/README-en.md#demo) first. It generates the example inputs and a candidate for 十 from hand-drawn rectangles. In the same checkout, choose a fresh output directory for the revision.

```sh
uv run --no-sync songti revise build/mini build/demo build/revised --chars 十 -j 1
uv run --no-sync python examples/measure_sample.py build/sample build/revised --html build/revised.html
```

Open `build/revised.html` to inspect the order and direction of the two strokes. The command preserves the drawing in `build/demo/`. A revision can leave a stroke unchanged when the original already satisfies the geometric conditions.

## Inspect the published data

The [main branch](https://github.com/1yx/makemeasongti/tree/main/volume) contains ready-to-use drawings. For example, the first path in [宋](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/5b8b.json) has a matching `centerline[0]` that runs from pen down to pen up. See [data formats](https://github.com/1yx/makemeasongti/blob/engine/docs/data-en.md).

| File | Contents |
| --- | --- |
| [graphics.txt](https://github.com/1yx/makemeasongti/blob/main/volume/graphics.txt) | One drawing per line in character list order |
| [catalogue.json](https://github.com/1yx/makemeasongti/blob/main/volume/catalogue.json) | Stroke codes and sources |
| [evidence.jsonl](https://github.com/1yx/makemeasongti/blob/main/volume/evidence.jsonl) | Verification evidence for each drawing |
| [summary.json](https://github.com/1yx/makemeasongti/blob/main/volume/summary.json) | Totals and edition digests |

## Running the engine

### Options and resuming an interrupted run

- `-j` controls workers and defaults to 2.
- `--chars 十` selects a subset. Duplicates are removed and list order restored. Use its own directory and repeat the selection during verification.
- `infer` checks the code, inputs, strategy and selected characters in `run.json`. Repeat the command to resume. Worker count may change. Incomplete or mismatched files move to `unpaired/`. Give other writing commands fresh directories.
- `revise --passes retrace,stems` selects methods. [rules.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/rules.py) lists all methods and their default order. The source stays intact. At startup the command records file digests and omissions. At completion it checks code, data and original files again. If inputs changed, rerun in a new directory.

### Reading logs

Batch progress appears on standard error and in `progress.json`. Standard output carries the JSON summary. Drawings are stored by code point. The `search/` directory records retrieval, generation concerns, direction corrections and median fallbacks. The `edits/` directory records revision methods and parent digests. Only `audit` determines approval.

| Exit status | Meaning |
| --- | --- |
| 0 | Completed. Inspect each group’s counts for comparison experiments. |
| 1 | A drawing was missing, a revision was incomplete or review is pending. An unhandled runtime error can also return 1. Confirm that the summary was completed. |
| 2 | Usually an argument, file, version or external program error. Read standard error. |

## Reading comparisons

`songti compare` compares two completed audits in the same character order with the same evidence, verifier and browser environment. The `transitions` table counts movements among `passed`, `review` and `missing`. Look at both `gained` and `lost` since a new pass can offset a regression. The [verification report](https://github.com/1yx/makemeasongti/blob/engine/docs/results-en.md) shows how the measurements are interpreted.

### New findings without a status change

The `findings` section in `summary.json` compares only drawings available on both sides. The `added` and `removed` fields count records. The `with_additions` field counts characters with new records. Per-character details in `changes.jsonl` are `null` if a file was missing. See `transitions` for omissions.

Match findings by type and stroke number. If a finding specifies `affected`, match the affected stroke and any `geometry.at` location. This avoids recounting an existing problem when a repaired neighbor disappears from its list. Match duplicates at the same location individually. Without a location only stroke numbers distinguish records of the same type. Check both original evidence files when interpreting a change.
