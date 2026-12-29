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

The `transcribe` command took an edition produced by inference, geometric revision and individual checks. Of 2,812,011 boundary coordinate pairs, 2,200,663 could refer directly to original ink. Plans also store interior seams, stroke order and medians that the font does not supply. Assembly and verification run separately through `assemble` and `audit`. Plans exclude previous decisions.

The assembled `graphics.txt` matched [the v1.0.3 point volume](https://github.com/1yx/makemeasongti/blob/v1.0.3/volume/graphics.txt) byte for byte. At 100 px and after downsampling from 400 px, the browser found no missing or excess ink reaching an alpha difference of 160/255. Cross-typeface checks, internal seams, medians and stroke indices still need individual inspection. Reversing a median, for example, leaves the composite image unchanged.

For a supplementary check, we approximated each curve with 24 line segments. At 100 px, the largest area difference between the assembled outlines and the original glyph was 0.097 square pixels. Six medians extended slightly beyond their polygonal outlines, each by less than one pixel of total path length. These measurements apply to this typeface, reference set and display scale.

### SVG centerlines in 2.0.1

Converting the public rebuild and converting the independently audited drawings produced identical `graphics.txt` files. All 11,062 characters retain the stroke order of 1.0.3. All 133,685 strokes retain their outlines and endpoints. Of those strokes, 69,420 use quadratic or cubic Béziers and 64,265 use only line segments.

We compared points at matching fractions of the distance traveled. The largest deviation was 0.1012 px in a 100 px square. The geometry check found no self-intersections or segments outside the ink. A separate Chromium run sampled 30,544,986 positions and classified nine starting points as outside. All nine fell on the outline at their original coordinates. The browser’s rounding shifted them by less than 0.000003 px at this size.

### Shared serifs in version 1.0.3

In the left half of [妈](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/5988.json), the end of the horizontal and the start of the falling stroke share a serif. Cutting along the diagonal made the horizontal bulge downward. The falling stroke now retains the lower curve, the horizontal returns to a level edge, and the median endpoints sit inside their respective strokes.

Compared with 1.0.2, the outlines and medians of 369 strokes changed across 183 characters. In 180 characters the change involved just the pair. Three required a new cut along a neighboring stroke as well. The other 10,879 glyph files are byte-for-byte identical. Character order, stroke order, path sources and stroke counts are unchanged. Rebuilding from the public font and character list produced the same combined file as the audited edition.

### Vertical and diagonal junctions in version 1.0.2

In [袴](https://github.com/1yx/makemeasongti/blob/main/volume/glyphs/88b4.json), the head of stroke 3 covered part of stroke 2. At 100 px the overlap measured 0.61 square pixels. It left the combined silhouette intact but interrupted the diagonal when the strokes were colored separately.

The previous check accepted all 73 affected drawings. The independent overlap check identified the intruding stroke in each. A single geometric rule corrected one outline per character and preserved every median and the stroke order. The other 10,989 glyph files stayed byte-for-byte identical. All 11,062 drawings passed after reassembly.

## General inference

This run excluded the reviewed plans. The engine removes redundant diagonals at a crossing when both strokes have continuous edges and the shared area can be assigned as a whole. Ambiguous cuts remain in place. The engine also tries to share a serif between a horizontal and a falling stroke, and retries the local split when a bend may have been cut in two.

Retrieval excluded each target’s own sample. The library contained 7,157 samples, including 1,172 confirmed by people, 1,519 from baseline comparisons and 4,466 generated recursively. Samples can share indirect ancestry. These figures measure target exclusion within the production library. A blind test with disjoint typefaces, components or sample lineages would measure a different kind of generalization.

### From candidates to geometric revision

The `adaptive` strategy produced candidates for all 11,062 characters. We independently audited the candidates after retries and again after geometric revision. Both columns cover the same characters.

| Group | Total | Passed after retries | Passed after revision | Pending | Pass rate |
|---|---:|---:|---:|---:|---:|
| Tier 1 | 3,500 | 3,417 | 3,438 | 62 | 98.23% |
| Tier 2 | 3,000 | 2,870 | 2,902 | 98 | 96.73% |
| Tier 3 | 1,605 | 1,532 | 1,548 | 57 | 96.45% |
| Official table | 8,105 | 7,819 | 7,888 | 217 | 97.32% |
| Outside the table | 2,957 | 2,638 | 2,668 | 289 | 90.23% |
| All characters | 11,062 | 10,457 | 10,556 | 506 | 95.43% |

The next table groups the same characters by their initial reference source.

| Initial reference | Total | Passed after retries | Passed after revision | Pending | Pass rate |
|---|---:|---:|---:|---:|---:|
| Make Me a Hanzi | 7,917 | 7,577 | 7,640 | 277 | 96.50% |
| AnimCJK | 661 | 610 | 616 | 45 | 93.19% |
| Supplementary | 2,484 | 2,270 | 2,300 | 184 | 92.59% |

Geometric revision changed 433 drawings and brought 99 more through independent verification. No passing character fell back to review. Comparing findings at the same stroke and location showed 216 removals and no additions.

General inference left 506 characters for review. Cross-typeface comparisons found order discrepancies in 214 characters and structural differences in 209. Another 195 had internal edge turns and 178 had strokes that failed to cross in their shared region. Categories can overlap. The separately assembled, reviewed edition passed independent verification for all 506 characters.

### Why generator warnings cannot decide approval

After retries, 638 candidates had generation warnings and 238 of them passed independent verification. Of 10,424 candidates without warnings, 205 failed. Approving every unflagged drawing would miss those 205 cases.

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

## Edition fingerprints

The following SHA-256 digests identify the source list, stroke order table, plans and published drawings. See the [sources](https://github.com/1yx/makemeasongti/blob/engine/docs/data-en.md#sources-for-the-wenjin-edition) for their roles.

| File or manifest | SHA-256 |
| --- | --- |
| `gsc_db.csv` | `9948845f17a7865c0f43efa5bbf9d1fa60ecdce02391083cae1e430e5aad9fde` |
| `汉字笔顺表_通用规范汉字8105.tsv` | `7b63722ad80808a83a0b78ae8514c0913ebd79a726dc5b1835ca5414daa6e575` |
| [Plan digests in source order](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README-en.md#provenance-and-integrity) | `10bccd5dfa49daeb0d6d3e00982221d8ed0ca36cc65608461dd5b83de59d6bc1` |
| v1.0.3 [graphics.txt](https://github.com/1yx/makemeasongti/blob/v1.0.3/volume/graphics.txt) | `e36b2bf888feb18539c5f7d9e6903cf993677ced2923addfb16d7ae93ac23274` |
| v2.0.1 [graphics.txt](https://github.com/1yx/makemeasongti/blob/main/volume/graphics.txt) | `3c484bef61439e2fb64ae702f208533afe8d542d65eb7aa65e40dd86782b8a7a` |
| [evidence.jsonl](https://github.com/1yx/makemeasongti/blob/main/volume/evidence.jsonl) | `ffc91fc966f756305eb040dcdf622b11bb2479ab65ebbf19b134b99f979a597a` |
