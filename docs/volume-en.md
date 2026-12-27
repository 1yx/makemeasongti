# Running the full character set

[简体中文](https://github.com/1yx/makemeasongti/blob/engine/docs/volume.md) · **English**

Start with the [hand-drawn demo](https://github.com/1yx/makemeasongti/blob/engine/README-en.md#demo) if you have only the code. The full commands assume you have obtained and checked the appropriate fonts, examples and reference materials. Run from the engine branch root. Outputs stay on the local machine.

## Installation

```sh
uv sync --locked
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
uv run --no-sync songti --help
```

The full run used Python 3.11.15, uv 0.10.10, Node.js 26.5.0 and pnpm 12.30.1. [uv.lock](https://github.com/1yx/makemeasongti/blob/engine/uv.lock) and [pnpm-lock.yaml](https://github.com/1yx/makemeasongti/blob/engine/pnpm-lock.yaml) pin Python and Node dependencies. Segmentation and median fitting need Node. The `audit` and `regress` commands also need Chromium, system Heiti SC and the WenKai TTF in the reference pack. The complete measurements were verified on macOS. Missing required fonts stop verification.

For a wheel installation, keep a virtual environment inside your project. Install Playwright in the project’s `node_modules` above that environment so [screen.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/inspect/screen.mjs) can locate it by walking up the directory tree.

## Rebuild a reviewed edition

```text
local/
  library/      Original ink, samples, structures, outline atlas and checksums
  edition/      Local plans, read only when --edition is omitted
  reference/    Independent originals and external references
  controls/     Blinded drawings and separate human labels
```

```sh
uv run --no-sync python tools/reproduce.py local build/reproduction --edition data/wenjin-2.100 -j 2
```

[reproduce.py](https://github.com/1yx/makemeasongti/blob/engine/tools/reproduce.py) compares the two target lists, assembles the [reviewed plans](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README-en.md) against the original outlines, measures the controls and full edition independently, then exports and verifies the copy. Use a new output directory. The `report.json` file separates control statistics from edition results. If any character is pending, the command exits with status 1 and leaves `volume/` unwritten. When changing the verifier, also compare the before and after stroke findings on the same controls.

The [web explorer](https://github.com/1yx/makemeasongti/blob/web/README-en.md) can read either the resulting volume or [the published copy](https://github.com/1yx/makemeasongti/tree/main/volume).

## Rebuild and verify step by step

Use separate directories from the one-command run to investigate discrepancies.

```sh
uv run --no-sync songti assemble local/library data/wenjin-2.100 build/rebuilt
uv run --no-sync songti regress local/reference local/controls build/regression -j 2
uv run --no-sync songti audit local/reference build/rebuilt build/verified -j 2
uv run --no-sync songti publish local/reference build/rebuilt build/verified build/volume
uv run --no-sync songti check build/volume
```

| Question | Output |
| --- | --- |
| Which controls were accepted or rejected, and which target strokes were missed? | `build/regression/evaluation.json` |
| How many passed, and what needs review? | `build/verified/summary.json` |
| Which strokes triggered a finding? | `build/verified/results.json`, keyed by lowercase hex code point |
| What ink, reference and conflict-resolution evidence exists? | `build/verified/evidence/<hex>.json` |
| Which browser measurements and fonts were used? | `build/verified/browser/<hex>.json` and `build/verified/browser/runtime.json` |
| What is exported under `build/volume/`? | [graphics.txt](https://github.com/1yx/makemeasongti/blob/main/volume/graphics.txt), [glyphs](https://github.com/1yx/makemeasongti/tree/main/volume/glyphs), [evidence.jsonl](https://github.com/1yx/makemeasongti/blob/main/volume/evidence.jsonl), [catalogue.json](https://github.com/1yx/makemeasongti/blob/main/volume/catalogue.json), [summary.json](https://github.com/1yx/makemeasongti/blob/main/volume/summary.json) and [checksums.json](https://github.com/1yx/makemeasongti/blob/main/volume/checksums.json) |

`publish` requires a complete pass in the original list order. It checks that every stroke belongs to the measured drawing and that audit sources, code digests and browser results match. `check` verifies consistency among exported files. Keep the audit directory and reference pack digest alongside the export when preserving full review records.

## Inference without plans

### Compare original and revised candidates

```sh
uv run --no-sync python tools/evaluate.py local build/search-run -j 3
```

Only `library/` and `reference/` are required. Select a subset with `--chars 十蛯` or run the baseline with `--strategy fast`. Supply a fresh output directory.

[evaluate.py](https://github.com/1yx/makemeasongti/blob/engine/tools/evaluate.py) waits until both batches are saved before starting verification. Both lists retain missing drawings. The script checks target order, candidate and parent digests and whether any sample records use the target itself. It returns 0 when both batches have no pending cases. Missing or unresolved drawings return 1 and still produce a report. Check standard error for missing inputs, inconsistencies and exceptions. This experiment keeps the two batches separate.

| Output | Purpose |
| --- | --- |
| `evaluation/report.json` | Pass rates, changes by character and stroke, and generation warnings compared with independent decisions |
| `evaluation/original/report.md`, `evaluation/revised/report.md` | Tiers, references and issue distributions |
| `evaluation/differences/changes.jsonl` | Decisions and stroke numbers before and after each revision |

### Run in stages

Use independent directories for this sequence and the one-command experiment.

```sh
uv run --no-sync songti infer local/library build/generic --strategy adaptive -j 3
uv run --no-sync songti audit local/reference build/generic build/qa-generic -j 2
uv run --no-sync songti revise local/library build/generic build/proposals -j 2
uv run --no-sync songti audit local/reference build/proposals build/qa-proposals -j 2
```

Once all four directories exist, run `uv run --no-sync python tools/evaluate.py local build --collect` to create `build/evaluation/`. Existing reports are protected from overwrite.

Measure original and revised candidates separately. The `revise` command reads originals and candidates and accepts no `qa-generic` argument. To measure a first-pass baseline, use `--strategy fast` in a separate directory. A missing drawing can make generation exit with status 1. Run verification separately to count omissions. Chaining these experiments with `&&` would skip that measurement.

To quantify the effect of retries, rerun the first-pass strategy with the same version. The two `run.json` files must agree in every field except `strategy`. Count missing drawings in both denominators.

```sh
uv run --no-sync songti infer local/library build/fast --strategy fast -j 3
uv run --no-sync songti audit local/reference build/fast build/qa-fast -j 2
uv run --no-sync songti compare build/qa-fast build/qa-generic --output build/retry-difference
uv run --no-sync songti compare build/qa-fast build/qa-proposals --output build/overall-difference
```

### Options and resuming an interrupted run

- `-j` controls workers and defaults to 2.
- `--chars 十蛯` selects a subset. Duplicates are removed and list order restored. Use its own directory and repeat the selection during verification.
- `infer` checks the code, inputs, strategy and selected characters in `run.json`. Repeat the command to resume. Worker count may change. Incomplete or mismatched files move to `unpaired/`. Give other writing commands fresh directories.
- `revise --passes retrace,stems` selects methods. [rules.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/rules.py) lists all methods and their default order. The source stays intact. At startup the command records file digests and omissions. At completion it checks code, data and original files again. If inputs changed, rerun in a new directory.

### Reading logs

Batch progress appears on standard error and in `progress.json`. Standard output carries the JSON summary. Drawings are stored by code point. The `search/` directory records retrieval, generation concerns, direction corrections and median fallbacks. The `edits/` directory records revision methods and parent digests. Only `audit` determines approval.

| Exit status | Meaning |
| --- | --- |
| 0 | Completed. Inspect each group’s counts for comparison experiments. |
| 1 | A drawing was missing, a revision was incomplete or review is pending. An unhandled runtime error can also return 1. Confirm that the summary was completed. |
| 2 | Usually an argument, file, version or external program error. Read standard error. |

## Report by tier and reference

```sh
uv run --no-sync songti stats local/library local/reference build/reproduction/audit --output build/stats-reproduction
uv run --no-sync songti stats local/library local/reference build/qa-generic --output build/stats-generic
uv run --no-sync songti stats local/library local/reference build/qa-proposals --output build/stats-proposals
```

Select a new directory for `report.md` and `summary.json`. This reuses recorded audits without launching a browser. It checks both target lists, order, audit digests and per-character totals. It groups by `tier` and the first available external trajectory source. Each character counts once in each table. Later reference substitutions during verification leave the reporting group unchanged.

For a subset, include all selected targets, even missing ones. The full list size is `inventory`. The audited selection size is `overall.total`. Each issue counts unique characters, and a character can have several issues. Consult the corresponding `results.json` for exact stroke numbers.

## Compare two audits

```sh
uv run --no-sync songti compare build/qa-generic build/qa-proposals --output build/difference
```

Use identical list order, reference pack, verifier and browser environment. Comparison validates the `results.json` digest, queue and identifiers. Different decisions on identical drawings stop the command and identify the character. Comparison never rewrites drawings or decisions.

- The `transitions` matrix in `summary.json` uses previous states for rows and new states for columns. States are `passed`, `review` for an existing file awaiting review, and `missing`. The last two sum to `flagged` in the audit.
- `gained` counts new passes. `lost` counts regressions. A net change of zero can hide both a recovery and a regression.
- `changes.jsonl` lists files that changed in original list order, including unchanged decisions. Each entry includes both digests, issue types and stroke numbers. Omitting `--output` prints only a summary.

### New findings without a status change

The `findings` section in `summary.json` compares only drawings available on both sides. The `added` and `removed` fields count records. The `with_additions` field counts characters with new records. Per-character details in `changes.jsonl` are `null` if a file was missing. See `transitions` for omissions.

Match findings by type and stroke number. If a finding specifies `affected`, match the affected stroke and any `geometry.at` location. This avoids recounting an existing problem when a repaired neighbor disappears from its list. Match duplicates at the same location individually. Without a location only stroke numbers distinguish records of the same type. Check both original evidence files when interpreting a change.
