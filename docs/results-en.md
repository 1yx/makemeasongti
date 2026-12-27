# Wenjin Mincho verification report

[简体中文](https://github.com/1yx/makemeasongti/blob/engine/docs/results.md) · **English**

The edition has **11,062 characters and 133,685 strokes** in the original order of `gsc_db.csv`. Count each code point once, including compatibility characters. The target display is an animation in a 100-pixel square. We measured two different tasks.

1. Can the [reviewed plans](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README-en.md), with their cuts, order and directed paths, reconstruct the edition and pass a fresh independent audit?
2. How far can general inference go using original ink, stroke names, structure and samples of other characters, without the plans?

## Reconstructing the reviewed edition

| Scope | Characters | Strokes | Independent passes | Pending |
| --- | ---: | ---: | ---: | ---: |
| Tier 1 | 3,500 | 33,959 | 3,500 | 0 |
| Tier 2 | 3,000 | 35,236 | 3,000 | 0 |
| Tier 3 | 1,605 | 19,249 | 1,605 | 0 |
| Outside the table | 2,957 | 45,241 | 2,957 | 0 |
| Total | 11,062 | 133,685 | 11,062 | 0 |

The `transcribe` command took an edition produced by inference, geometric revision and individual checks. Of 2,812,787 boundary coordinate pairs, 2,200,949 could refer directly to original ink. Plans also store interior seams, stroke order and medians that the font does not supply. Assembly and verification run separately through `assemble` and `audit`. Plans exclude previous decisions.

The assembled `graphics.txt` matched [the published file](https://github.com/1yx/makemeasongti/blob/main/volume/graphics.txt) byte for byte. At 100 px and after downsampling from 400 px, the browser found no missing or excess ink reaching an alpha difference of 160/255. Cross-typeface checks, internal seams, medians and stroke indices still need individual inspection. Reversing a median, for example, leaves the composite image unchanged.

Supplementary measurements found seven medians touching or slightly crossing an edge. At 100 px each stayed within 0.20 px in distance and 1 px in accumulated length. The maximum difference between discretized contours and original ink was 0.097 square pixels. The results apply to this typeface, references and display scale. Larger print sizes and other fonts require separate evaluation.

### Where a vertical meets a diagonal

In [袴](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/88b4.json), the head of stroke 3 covered part of stroke 2. At 100 px the overlap measured 0.61 square pixels. It left the combined silhouette intact but interrupted the diagonal when the strokes were colored separately.

The previous check accepted all 73 affected drawings. The independent overlap check identified the intruding stroke in each. A single geometric rule corrected one outline per character and preserved every median and the stroke order. The other 10,989 glyph files stayed byte-for-byte identical. All 11,062 drawings passed after reassembly.

## General inference

We reran the junction rule and independent inspection on all 11,062 saved drawings from the general inference experiment after geometric revision. No outline changed. The per-character results matched byte for byte, with 10,549 passes and 513 drawings for review.

We also ran inference from scratch without saved plans for the 73 affected characters and 17 controls. Both versions produced identical drawings and passed 87 of 90 before revision and 88 after it. 徽 and 襫 still needed review for other strokes. Their saved plans passed the full audit.

Retrieval excluded each target’s own sample. The library contained 7,157 samples, including 1,172 confirmed by people, 1,519 from baseline comparisons and 4,466 generated recursively. Samples can share indirect ancestry. These figures measure target exclusion within the production library. A blind test with disjoint typefaces, components or sample lineages would measure a different kind of generalization.

### Search strategies on the same inputs

Only `strategy` differed in the two `run.json` files. All 11,062 records matched on first-attempt success, unresolved positions and median fallback counts. When adaptive search retained the first drawing, the file digest matched too. Both batches used the same independent verifier.

| Scope | Total | First attempt | After retries | After revision | Pending | Pass rate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Tier 1 | 3,500 | 3,304 | 3,409 | 3,434 | 66 | 98.11% |
| Tier 2 | 3,000 | 2,764 | 2,864 | 2,902 | 98 | 96.73% |
| Tier 3 | 1,605 | 1,467 | 1,523 | 1,546 | 59 | 96.32% |
| Official table | 8,105 | 7,535 | 7,796 | 7,882 | 223 | 97.25% |
| Outside the table | 2,957 | 2,465 | 2,630 | 2,667 | 290 | 90.19% |
| All characters | 11,062 | 10,000 | 10,426 | 10,549 | 513 | 95.36% |

Grouping by the first available trajectory reference counts the same 11,062 characters again.

| Initial reference | Total | First attempt | After retries | After revision | Pending | Pass rate |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Make Me a Hanzi | 7,917 | 7,279 | 7,557 | 7,634 | 283 | 96.43% |
| AnimCJK | 661 | 569 | 608 | 616 | 45 | 93.19% |
| Supplementary evidence | 2,484 | 2,152 | 2,261 | 2,299 | 185 | 92.55% |

The first attempt left 883 drawings pending and 179 missing. Retries produced a file for every character. Of these, 334 pending and 99 missing cases passed, while seven passes regressed. Geometric revision changed 464 drawings, gained 123 passes and lost none. Comparing [matching strokes and locations](https://github.com/1yx/makemeasongti/blob/engine/docs/volume-en.md#new-findings-without-a-status-change) removed 260 findings and added none.

Comparing the first attempt directly with the revised batch gives 553 new passes and four losses, a net gain of 549. 孱, 獭 and 韟 regressed during retries and recovered after revision. 寄, 孽, 藝 and 聻 remained pending. Adding gains across stages would count recoveries twice. No audit-based choice between competing versions was made for individual characters.

Among the 513 remaining cases, cross-typeface order and structural differences each affected 217 characters, internal edge turns affected 201 and overlapping regions without the required crossing affected 185. A character may have multiple findings. The separately assembled and independently verified edition includes all 513.

### Why generator warnings cannot decide approval

After retries, 646 characters had generation warnings and 233 of them passed independent verification. Of 10,416 without warnings, 223 failed. Accepting every unflagged drawing would miss those 223 cases. Repeating the same score adds no independent evidence.

### Horizontal strokes crossing one vertical

In [筆](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/7b46.json), strokes 9 and 10 are horizontal and belong to different levels of the component structure. Comparing only the lowest-level component misses their inversion. Both cross vertical stroke 12, which supplies a geometric ordering for the rows.

In the reviewed edition, 196 characters had matching groups. The rule left all intact drawings unchanged. Swapping adjacent rows one pair at a time produced 441 perturbations. The rule restored all 441 original outlines and medians. This experiment covers only adjacent inversions satisfying those geometric conditions. See the [synthetic tests](https://github.com/1yx/makemeasongti/blob/engine/tests/test_crossing_rows.py).

Among the inferred candidates, the rule changed only strokes 9 and 10 of 筆. Independent verification confirmed both order conflicts had cleared.

## Blinded controls

The program relabeled samples by digest and concealed their groups and human judgments from the verifier. It read labels after recording decisions. These controls had also been used during development. They measure regressions and cannot estimate error rates on unseen fonts.

| Controls | Drawings | Passed | Flagged | Target strokes | Targets detected |
| --- | ---: | ---: | ---: | ---: | ---: |
| Human-approved | 322 | 318 | 4 | — | — |
| Human-rejected | 60 | 0 | 60 | 88 | 88 |

- Relative to the human labels, false rejections were 4/322 and false acceptances 0/60. Reviewers identified specific strokes in 59 of the 60 rejected drawings. Every target stroke was detected. An unrelated finding on the same character did not count.
- The third medians of 派 and 湾 self-intersected. Strokes 3 and 4 of 锡 conflicted with printed positions and external order. The new check also caught stroke 3 covering part of stroke 2 in 神. Retaining the original human labels raises the count from three to four. The four corrected drawings passed independent verification.
- The two controls for [蛯](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/plans/86ef.json) have the same stroke count but different segmentation. The verifier must identify stroke 10 on the faulty version and accept the correct one. See the [published glyph](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/86ef.json).

## Stroke order and path sources

The 8,105 standard characters use GF 0023–2020 and its printed diagrams. The other 2,957 use the type designer’s order table with supplementary checks against annexes, components or stroke records. Eleven CSV counts differ from the adopted stroke codes. Both values are recorded under `conflicts` in [summary.json](https://github.com/1yx/makemeasongti/blob/main/volume/summary.json).

| Character | CSV | Used | Character | CSV | Used |
| --- | ---: | ---: | --- | ---: | ---: |
| 䥺 | 12 | 9 | 䞍 | 15 | 12 |
| 䜩 | 23 | 18 | 䌷 | 11 | 8 |
| 蓞 | 16 | 13 | 䦆 | 28 | 25 |
| 䦶 | 14 | 9 | 䲡 | 20 | 17 |
| 莻 | 13 | 10 | 䦂 | 18 | 15 |
| 䲣 | 21 | 18 | | | |

Initial references covered 7,917 characters from Make Me a Hanzi and 661 from AnimCJK. Another 2,484 needed additional evidence. When position, shape or direction differed, both references and the reason for choosing one were retained. The following counts group the final records by primary path. A catalogue entry can list more than one source.

| Primary path | Characters |
| --- | ---: |
| Make Me a Hanzi | 7,734 |
| GlyphWiki | 2,530 |
| AnimCJK | 524 |
| Component comparison | 182 |
| Frame-by-frame tracing | 56 |
| Stroke annotations | 36 |

## Reproducing the measurements

See the [run guide](https://github.com/1yx/makemeasongti/blob/engine/docs/volume-en.md) for reconstruction, blinded controls and inference. The [source list](https://github.com/1yx/makemeasongti/blob/engine/docs/data-en.md#sources-for-the-wenjin-edition) describes the required local materials. Keep inputs and exports separate. These SHA-256 values identify the edition and experiment.

| File or manifest | SHA-256 |
| --- | --- |
| `gsc_db.csv` | `9948845f17a7865c0f43efa5bbf9d1fa60ecdce02391083cae1e430e5aad9fde` |
| `汉字笔顺表_通用规范汉字8105.tsv` | `7b63722ad80808a83a0b78ae8514c0913ebd79a726dc5b1835ca5414daa6e575` |
| Library `checksums.json` | `8219861de973c6f9558f3f03ca45eabb479f38b20e9c3cd30e4d84b0fbc4b780` |
| [Plan digests in source order](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README-en.md#provenance-and-integrity) | `5e0d11a537e1ea381e8f02767968e915d4b801cf9c0777def1085376cc1be8f6` |
| Reference `checksums.json` | `2e420c74d1a73315301c32fbbd9e8a4d6be54efcfa6d369fb42e5e98ccda79f4` |
| Controls `checksums.json` | `d0ce6d8ad78f8f0f464fb287f639f6ab46143eed6c86cc0f93fcf351d9b31824` |
| [graphics.txt](https://github.com/1yx/makemeasongti/blob/main/volume/graphics.txt) | `14db88095a97d0a079f1b93f761a683f0a6adafe2d9b1649cba5a05f4318ed3c` |
| [evidence.jsonl](https://github.com/1yx/makemeasongti/blob/main/volume/evidence.jsonl) | `2259b07355a6fc73c53b234d7c538005b16537444b85b6c307b75b5574ead8de` |
