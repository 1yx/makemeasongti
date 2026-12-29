# From a glyph to a writing animation

[简体中文](https://github.com/1yx/makemeasongti/blob/engine/docs/algorithm.md) · **English**

A typeface supplies a filled region. Stroke order describes a sequence of directed movements. The missing information is which stroke owns the ink where strokes meet. In 十, the horizontal and vertical strokes must both pass through the intersection. At a simple contact, the ink may belong to only one stroke. Both assignments can produce the same composite image.

## Separation of responsibilities

```mermaid
flowchart TD
  F[Original ink and structure] --> L[Candidate layout]
  D[Samples and features from other characters] --> L
  L --> S[Partition and assign faces]
  S --> M[Fit directed medians]
  M --> G[(Per-character JSON)]
  G --> R[Geometric revision]
  R --> H[(Revised JSON)]
  P[Editable plans and original anchors] --> A[Assembly]
  A --> B[(Rebuilt JSON)]
  G --> I[Independent verification]
  H --> I
  B --> I
  E[Original copy, standards, fonts and external paths] --> I
  I --> Q{Complete and consistent evidence for the full list?}
  Q -->|Yes| T[Fit directed SVG paths]
  T --> U{Saved curves pass an independent check?}
  U -->|Yes| V[Export edition]
  U -->|No| W
  Q -->|No| W[Keep pending characters and stroke numbers]
```

Generation uses templates, classifications and trial cuts. Verification rereads paths from disk without rankings, source templates, approval labels or repair logs. Shared code is limited to file formats, coordinates, path parsing and basic geometry. [The independence tests](https://github.com/1yx/makemeasongti/blob/engine/tests/test_independence.py) check imports in the verifier and its shared dependencies.

## 1. Retrieve candidate layouts

Start at [infer.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/infer.py) and [cut/split.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/split.py). Python and Node exchange per-character JSON.

1. [library.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/library.py) loads the target skeleton on demand. Each sample stroke has a name, component, position within the component and availability flag. Missing measurements break a continuous run.
2. [order_index.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/retrieval/order_index.py) indexes full component identities, stroke names and quantized directions. It stores a sorted suffix per valid start, uses binary search for matching prefixes, then restores stable source order. Long sequences only retrieve samples. Match length cannot authorize a repair or approval.
3. [transfer.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/retrieval/transfer.py) excludes the target’s own sample, checks component placement and relative stroke positions, and samples large candidate sets deterministically. Retrieved outlines still have to fit the actual target ink.
4. When a direct component boundary is clear, search the same structural position first. Other layouts use order, direction and spatial relationships. A persistently missing stroke triggers retrieval with complete component labels. Region-based search checks whether each component covers its assigned ink exactly.

### Placement

[placement.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/retrieval/placement.py) groups strokes for retrieval. [donor_projection.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/retrieval/donor_projection.py) maps outlines, guides and seams into target coordinates. A horizontal line can have zero height and a vertical one zero width. Center a degenerate axis in the target box while scaling the other normally.

[projection.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/projection.py) separates the original `Ink` from the candidate `Projection`. Trials share read-only contours and raster data. A stable `ProjectionMode` identifies each layout. Layout changes preserve the order.

### Search strategies

| Strategy | Use | Search |
| --- | --- | --- |
| `fast` | Baseline | Prefer the first workable layout. |
| `wide` | Questionable layout | Try alternative layouts, samples and component correspondences. |
| `deep` | Difficult cases | Add local region search, repartitioning, bridges and anchors. |
| `adaptive` | Default | Start with `fast`. Run `wide` for missing drawings or unresolved cuts. Try `deep` if neither pass produces a drawing or the best draft has a horizontal that looks detached from an unresolved turn. |

Rank complete drawings by unresolved segmentation problems, then median fallbacks. On a tie, retain the earlier drawing. An empty `unresolved` list under `search/` describes the generator’s findings. Independent verification still has to measure the drawing.

## 2. Assign ink to strokes

[mesh.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/mesh.py) snaps projected edges toward concave corners, joins contact points with chords and partitions the ink into small faces. Projection and guides supply initial ownership. Assign weakly matched fragments without copying a neighbor’s ink to fill an empty stroke.

Two diagonals can split a crossing into four triangles. The engine looks for edges of the original glyph that continue in both directions. Two opposite edges alone could belong to one stroke. If the continuations support both directions and no other cut crosses the interior, the engine tries assigning the whole region. Usually each guide spans a different pair of opposite sides, and both strokes receive the region.

When all four sides continue native edges, the engine can account for a warped guide. In the last two strokes of 渡, one guide exits through an adjacent side. Both guides still enter and leave the region. Together they cross at least three different sides, and one guide spans two opposite sides. If the first assignment gives the region to just one stroke, the engine also requires two parallel native edges. The face graph can then reconnect the ends of a constant-width stroke across that region. Component boundaries still apply. The engine preserves cuts from the template and any straight edge that must continue through the crossing.

- [face_graph.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/face_graph.py) stores one row per face and one column per stroke. A crossing may set several columns in one row. A point contact cannot repair a disconnected stroke. Search through shared edges for paths within the ink, then redistribute remaining fragments.
- [cut/joins/](https://github.com/1yx/makemeasongti/tree/engine/src/songti/cut/joins) distinguishes crossings, contacts, shared edges and turns. [ownership.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/joins/ownership.py) coordinates ownership. [bar_ends.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/joins/bar_ends.py) handles horizontal and vertical ends and [diagonal_ends.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/joins/diagonal_ends.py) handles diagonals.
- [cut/regions/](https://github.com/1yx/makemeasongti/tree/engine/src/songti/cut/regions) proposes assignments for frames, bars, columns and gaps. Prefer complete strokes, then consider breaks, holes, direction and abnormal shapes.
- [cut/features/](https://github.com/1yx/makemeasongti/tree/engine/src/songti/cut/features) organizes examples by basic shape, start and end serifs and coverage at both ends. Whole and local shape comparisons serve generation only.
- [recovery.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/recovery.py) coordinates candidate repair. [roles.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/roles.py) swaps strokes of the same type only with a clear geometric order within a component. A cross-component swap must recover two independent regions and have no seam supporting the existing assignment. Move each outline with its median.

### Combining alternatives

During deep search, [draft_regions.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/regions/draft_regions.py) groups strokes that exchange ink between two drafts. Try a replacement only if the group preserves its union and reduces unresolved issues. A donor can supply several strokes. Slice source spans by actual stroke number. Recheck the entire character after combining. Compare direct and combined proposals with the same criteria. Skip point-by-point repairs when more than nine strokes are in question.

### Missing strokes

Inspect `search/` first. Even a well-aligned glyph can have a detached region far from its sketch. [_Search](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/split.py) keeps alternatives per character. Only when every ordinary deep candidate has an empty stroke may it retain a complete region proposal with remaining questions. Require a valid outline and guide per stroke and full ink coverage, without duplicating whole strokes.

If there is still no drawing, [detached_retry](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/regions/fallback.py) looks for separate components. Roles, relative stroke positions, connected components and holes must agree. Projected overlap must exceed half of each region. Align each region separately using its ink distribution. Nonlinear deformation invalidates old seams, so rebuild them from target concavities. Each component must reconstruct its assigned region. See [islands.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/retrieval/islands.py).

When detached regions also fail, [fallback.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/regions/fallback.py) can derive cuts directly from the original.

1. [continuity.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/regions/continuity.py) connects concavities where both edges continue and the open seam lies inside the ink. Recompute when the alignment changes. For a central face with four distinct arms, pair opposite arms in cyclic order and share the center. Reject this interpretation for holes, cycles or missing arms.
2. Several simultaneous seams can skip the required count. [contact_search.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/regions/contact_search.py) adds or removes up to three seams from the closest partition. Keep new seams inside a single region and preserve the crossing core. A fork whose edges extend away from a bar can be traced back up the stem.
3. [bands.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/retrieval/bands.py) limits matching by component only when positions, counts and structural paths agree. [pairing.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/retrieval/pairing.py) uses the Hungarian algorithm to assign positions to regions by location, scale, shape and coverage. A missing template can use skeleton direction and body estimates. Without a complete assignment the drawing remains missing.

Save unresolved issues with the candidate. Verification makes its own decision for each stroke.

## 3. Measure directed centerlines

[fit.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/fit.mjs) fits polygonal edges back to original curves before measuring each stroke. A guide can check length, suggest direction or supply a fallback. The resulting path must still be verified independently.

| Code | Operation |
| --- | --- |
| [grid.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/grid.mjs), [skeleton.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/skeleton.mjs) | Rasterize, compute a distance field and thin it into endpoints, intersections and pixel chains. |
| [trace.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/trace.mjs), [route.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/route.mjs), [body.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/body.mjs) | Prune short branches, bridge local breaks and measure the stroke body using the main route and ink. |
| [legs.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/legs.mjs), [segments.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/segments.mjs), [axes.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/axes.mjs) | Segment at turns and estimate each principal axis. |
| [stations.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/stations.mjs), [turns.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/turns.mjs), [chain.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/chain.mjs) | Sample both edges along normals, avoid serifs and contacts and join turns. |
| [caps.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/caps.mjs), [finish.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median/finish.mjs) | Calculate pen-down and pen-up points and record measurements. |
| [ti-median.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/ti-median.mjs) | Fit rising strokes and related upward segments using reference edges. |
| [direction.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/direction.mjs), [median-outside.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/median-outside.mjs) | Orient the path and locally retract out-of-bounds points. |

### A serif shared by two strokes

Isolate the third stroke of 妈. Its lower edge should be level. Cutting along the diagonal seam at the start of the preceding left-falling stroke leaves a bulge under the horizontal and clips the head of the other stroke. Once the curves and stroke positions are known, [shared_serifs.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/joins/shared_serifs.py) extends the left edge of the falling stroke and gives it the original lower curve. A separate curve runs from the tip of the horizontal into its level lower edge, tangent to the shaft. The two strokes share part of the serif. In 妈 the horizontal covers part of the head of the falling stroke, while its own tip remains fully visible. The feature vector therefore records coverage only at the start of the falling stroke.

If a neighboring stroke clips the tip, the engine projects the missing point and trims the result to the actual seam. Only the start of the falling stroke and the end of the horizontal move along their respective paths. The edit must preserve the union of the two outlines and leave any third stroke untouched. Otherwise the original drawing stands. The search log lists the affected one-based stroke numbers in `shared_serifs`. The inspector checks the saved drawing independently.

A misplaced cut through a turn can give a horizontal the same bulge. The search records a pair in `split_turns` when a sloping seam connects the rounded return to the lower edge of the horizontal and the other side belongs to an unresolved turning stroke. Adaptive search tries another partition and adopts the whole new drawing only if it resolves every cut. Otherwise it keeps the earlier candidate. The inspector checks the saved result in either case.

[stroke-forms.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/stroke-forms.mjs) classifies shapes, [stroke-contacts.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/stroke-contacts.mjs) records neighbors and [stroke_dimensions.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/js/stroke_dimensions.mjs) summarizes measurements for retrieval and candidate comparison. Equal-length guides can run in opposite directions. [A regression test](https://github.com/1yx/makemeasongti/blob/engine/tests/median.test.mjs) supplies forward, reversed and forward guides in one process to check that direction is recomputed.

## 4. Two ways to revise a drawing

**Automatic geometry rules** start at [rules.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/rules.py). Rules see original ink, outlines and medians. `revise` preserves its input and writes a new candidate with its parent digest. A local change can affect a neighbor. Recheck the whole drawing. [inspect_samples](https://github.com/1yx/makemeasongti/blob/engine/src/songti/inspect/runner.py) can blind both versions for comparison.

The default order handles backtracking, through-stems, interior turns, forks, shoulders, seams, parallel horizontal order and vertical heads that meet a diagonal. [edges.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/edges.py) maintains SVG segments, endpoints and controls. [curves.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/curves.py) restores curves where sampled points map unambiguously to the original. [caps.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/caps.py), [corners.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/corners.py) and [contact.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/contact.py) coordinate ends, turns and neighbors. Other methods require explicit selection. `summary.json` records the actual order.

For example, the top left of a frame can belong to the vertical or the start of a horizontal turn. The `stems` rule transfers ink without refitting medians. It measures the horizontal interval that will survive the cut. The turn must begin inside that interval and move right before the left fragment can go to the vertical. [The frame test](https://github.com/1yx/makemeasongti/blob/engine/tests/test_frame_entry.py) varies the starting path while preserving the two outlines. Verification independently checks the complete median and adjacent strokes.

A reconstructed edge may reclaim ink covered by the crossing partner. If a third stroke occupies the restored area, two-stroke evidence is insufficient. The same restriction applies to endpoint exchanges. A shared boundary alone is permissible. See [crossing tests](https://github.com/1yx/makemeasongti/blob/engine/tests/test_crossing_ownership.py).

[rows.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/rows.py) examines horizontal strokes crossing a common vertical. The two medians must intersect inside both bodies and both ink regions. Require at least three evenly spaced rows and a vertical written before or after the group. Swap outlines and medians only for a single inverted pair with all other rows consistent. Two rows, end contacts, irregular spacing or conflicting swaps leave the drawing intact. The rule uses shared geometry across components and reads neither character nor stroke names.

The [junction rule](https://github.com/1yx/makemeasongti/blob/engine/src/songti/cut/joins/stepped_caps.py) looks for a short shelf at the head of a shaft. Both ends of the adjacent diagonal must lie on the original ink boundary. The shelf must account for the entire overlap, with no third owner. Only then can the shaft follow the complete diagonal. The [`stepped-caps` revision](https://github.com/1yx/makemeasongti/blob/engine/src/songti/repair/stepped_caps.py) applies the same cut to saved outlines while preserving curves and medians.

**[Editable plans](https://github.com/1yx/makemeasongti/blob/engine/data/wenjin-2.100/README-en.md)** enter through [art.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/art.py). Boundaries reference original control points or explicit seam coordinates. Directed tracks preserve decisions about stroke ownership. Assembly expands the data and checks paths and versions. The plans stay separate from general search.

## 5. Independent verification

[runner.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/inspect/runner.py) checks the character, count, absolute commands and finite coordinates. Missing and malformed files are reported separately. Only readable files reach the browser, so the denominators may differ.

1. **Ink and display.** [screen.mjs](https://github.com/1yx/makemeasongti/blob/engine/src/songti/inspect/screen.mjs) draws the original and stroke union independently at 100 px and at 400 px averaged over 4 × 4 cells. An alpha difference of at least 160/255 counts as visible missing or excess ink. Separate supersampling and geometry check ownership, escaping medians, self-intersections, reversals and omissions.
2. **Four-way comparison.** Compare the Wenjin drawing, external directed paths, Heiti SC and LXGW WenKai. Paths provide position and direction. The two static typefaces provide structural evidence. The browser uses CDP to confirm the requested system font and disallow silent substitution.
3. **Order and motion.** Determine the applicable order code. For standard characters check stroke positions and printed ink as well. Investigate conflicts with independent KAGE segments, standards annexes and sourced stroke records. [witness.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/inspect/witness.py) preserves findings and the evidence resolving them. Incomplete cases stay pending.
4. **Evidence binding.** [volume.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/volume.py) checks file contents, original ink, browser results, reference sources, verifier version, individual stroke evidence and list order. A partial audit cannot publish the full edition. Offline `check` verifies a copy without creating fresh acceptance evidence.

[passage.py](https://github.com/1yx/makemeasongti/blob/engine/src/songti/inspect/passage.py) measures overlap in the finished outlines. It checks for a patch at the ink boundary beside a shared edge, near a descending stroke’s start but clear of both pen paths. It reports the intruding stroke and its neighbor even when the silhouette is intact. [Tests](https://github.com/1yx/makemeasongti/blob/engine/tests/test_stepped_caps.py) include a curved bulge that the cutter leaves untouched and a genuine crossing that should pass.

### From samples to SVG

The [fitter](https://github.com/1yx/makemeasongti/blob/engine/src/songti/centerline.py) keeps the endpoints and sharp corners. It uses `L` for straight segments and tries quadratic or cubic Bézier curves on smooth runs. If a chord between source samples crosses a concave edge, the [exporter](https://github.com/1yx/makemeasongti/blob/engine/src/songti/centerline_export.py) tries a small inward bend between the two samples.

The [independent check](https://github.com/1yx/makemeasongti/blob/engine/src/songti/centerline_check.py) reopens the saved paths and uses second derivatives to bound the sampling error. It checks containment, self-intersections and endpoints. It also measures the distance between the two paths at equal fractions of their lengths. A deviation above 0.2 px in a 100 px square blocks publication and identifies the affected stroke.

## 6. Why repeated passes can stall

More templates help rare shapes but cannot fix every placement error. Moving a dot to a neighboring stroke can preserve the composite area perfectly. Repeating the same layout and scoring process may never expose the error. Conversely, sparse examples alone cannot establish that the saved drawing is wrong.

Read `search/`, `edits/` and `evidence/` separately to locate the first failing stage. Formulate a geometric condition that applies across characters. Report unique characters and identified stroke numbers, counting retries only once.
