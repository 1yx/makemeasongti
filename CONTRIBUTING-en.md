# Contributing

[简体中文](https://github.com/1yx/makemeasongti/blob/engine/CONTRIBUTING.md) · **English**

Start with the [demo](https://github.com/1yx/makemeasongti/blob/engine/README-en.md#demo) and [tests](https://github.com/1yx/makemeasongti/blob/engine/README-en.md#tests). When changing generation, supply paired inputs showing when the geometric condition holds and when the shape should be left alone. When changing verification, include independent evidence and stroke-level regression results.

## Module boundaries

| Responsibility | Code | Permitted inputs |
| --- | --- | --- |
| Files and geometry | [files.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/files.py), [batch.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/batch.py), [paths.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/paths.py), [geometry.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/geometry.py) | File formats, coordinates, sampling and shared geometry |
| Generation and revision | [prepare.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/prepare.py), [infer.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/infer.py), [cut](https://github.com/1yx/makemeasongti/tree/engine/src/songti/cut), [js](https://github.com/1yx/makemeasongti/tree/engine/src/songti/js), [repair](https://github.com/1yx/makemeasongti/tree/engine/src/songti/repair) | Original ink, component structure, comparable samples and generation measurements |
| Editable plans | [art.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/art.py), [rebuild.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/rebuild.py) | Original glyphs and explicit stroke plans |
| Verification and regression | [inspect](https://github.com/1yx/makemeasongti/tree/engine/src/songti/inspect), [regression.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/regression.py) | Saved drawings, independent reference data and shared geometry. Read labels only after recording decisions |
| Reporting and comparison | [statistics.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/statistics.py), [comparison.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/comparison.py) | Saved audit records, list and reference metadata. Reports cannot change drawings or decisions |
| Edition export | [volume.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/volume.py) | Verification evidence, exported drawings and file digests |

## Generation rules

- Describe an observable geometric condition. For instance, two concavities extend in the same direction, two stroke bodies run through a crossing, or moving a fragment restores continuity at an edge. Explain why each stroke participates.
- Never use a target character, code point, list, character-specific stroke number or hashes of these to decide a cut, repair, exemption or approval. A fixed sequence of five or more stroke names cannot trigger a rule, even if split into shorter sequences. Shorter sequences still require local geometric evidence.
- Components and order may guide sample retrieval. Character identifiers may locate original ink, exclude the target template, identify sources, retrieve expected order and track drawing changes. Keep audit decisions out of candidates.
- Test renamed identifiers, added unrelated strokes, negative cases without a crossing and repeated runs. Use synthetic shapes or minimal redistributable examples. Keep production paths, fonts and personal directories out of fixtures.
- Put external adapters in [tools](https://github.com/1yx/makemeasongti/tree/engine/tools) and logs under `build/`. Avoid changing directories at import, picking up an implicit atlas from the environment or combining incompatible inputs.

## Changing verification

1. Describe the defect using saved outlines and medians. Give evidence such as missing original ink, a fragment assigned to a neighbor, an abrupt interior edge, a centerline crossing a boundary or a cross-typeface order conflict. Candidate scores remain dependent on generation even after a rename, a threshold change or a second calculation.
2. Compare the old and proposed rules on the same human-approved, rejected and known faulty strokes. Report false rejections and acceptances, drawings with identified strokes, exact target strokes detected and newly missed cases. A different failure in the same character cannot count as detecting the target.
3. Add independent checks for new misses and repeat the comparison before replacing a rule. Incomplete evidence remains pending. Candidate origin, classification, template similarity and revision logs cannot exempt a drawing.
4. Approval belongs to one measured drawing. Changes to a drawing, reference source or verifier require corresponding fresh evidence.

## Comparing generator changes

Use the same target characters and independent evidence before and after your change. Test with the [hand-drawn example](https://github.com/1yx/makemeasongti/blob/engine/README-en.md#demo) and include a minimal reproducible case. Report new omissions and regressions even if the total pass count rises. If the verifier also changes, evaluate both sets of saved drawings with the same verifier.

## Local checks

```sh
uv sync --locked --default-index https://pypi.org/simple
uv run --no-sync python -m unittest discover -s tests
node --test tests/*.test.mjs
uvx ruff check src tests tools examples
uvx ruff format --check src tests tools examples
uv build --wheel
```

Follow the Ruff settings in [pyproject.toml](https://github.com/1yx/makemeasongti/blob/engine/pyproject.toml). Use Prettier for JavaScript, offline examples and JSON. Send progress to standard error and JSON summaries to standard output. Keep the `if __name__ == "__main__"` guard on multiprocessing entry points.

## Before committing

Exclude `build/`, `.cache/`, `.venv/`, `node_modules/`, production exports and external inputs. Document the input scope, tools and limitations. Distinguish inferred candidates, revised drawings, reconstructions, independently passed drawings and cases pending review. Count a character only once across retries.
