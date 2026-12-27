"""Stroke-local ownership tests. No reference glyphs, medians or character IDs.

Each observation is a proposed repartition of a small set of strokes.
Compare the union before/after so local evidence cannot add or remove ink.
"""

from shapely.geometry import Polygon, box
from shapely.ops import unary_union

from songti.cut.features.width_transition import band, horizontal_bands, sides, stacked_seam
from songti.cut.features.width_transition import recover as width_transition
from songti.cut.joins.assignment_risks import local_assignment_risks
from songti.cut.joins.bar_ends import inspect_bar_ends
from songti.cut.joins.contact_recut import (
    inspect_endpoints,
    inspect_oblique_contacts,
    inspect_rail_contacts,
    inspect_three_way,
    terminal_contacts,
)
from songti.cut.joins.covered_spurs import shared_spike
from songti.cut.joins.crossings import (
    inspect_crossing_caps,
    inspect_crossings,
    inspect_falling_seams,
    inspect_splices,
    inspect_tabs,
)
from songti.cut.joins.diagonal_ends import inspect_diagonal_ends
from songti.cut.joins.fold_contacts import (
    double_crossing,
    folded_crossing,
    notch_repairs,
    restore_crossed_rail,
)
from songti.cut.joins.outline_ops import cut, good
from songti.cut.joins.overlap import inspect_overlap
from songti.cut.joins.topology import frame_head
from songti.cut.retrieval.bars import inspect_bars, inspect_joined_frames


def inspect(names, original, apply=False, *, transitions=True):
    """Propose local exchanges, or apply them sequentially to a private copy.

    All rules share the same union and area checks. The caller receives
    one-based slot numbers in either mode. No rule can approve a glyph.
    """
    ps = list(original)
    log = []

    def change(rule, ids, after, max_growth=2.35, min_ratio=0.51, min_delta=180):
        before = [ps[i] for i in ids]
        after = [p if good(p) else p.buffer(0) for p in after]
        if not all(good(p) for p in after):
            return False
        if any(not min_ratio < a.area / b.area < max_growth for a, b in zip(after, before)):
            return False
        if unary_union(before).symmetric_difference(unary_union(after)).area > 0.01:
            return False
        delta = sum(a.symmetric_difference(b).area for a, b in zip(after, before))
        if delta < min_delta:
            return False
        log.append(dict(rule=rule, strokes=[i + 1 for i in ids], area=round(delta)))
        if apply:
            for i, p in zip(ids, after):
                ps[i] = p
        return True

    def group(i, labels):
        return names[i : i + len(labels)] == labels and all(
            good(p) for p in ps[i : i + len(labels)]
        )

    _stacked_and_folded(names, ps, group, change)
    _duplicate_entries(names, ps, group, change)
    _inner_grid(names, ps, change)
    inspect_bar_ends(names, ps, group, change)
    inspect_diagonal_ends(names, ps, group, change)

    inspect_joined_frames(names, ps, change, good, band)
    inspect_bars(names, ps, change, good, band, cut)
    inspect_crossings(names, ps, change, good, band, cut)
    inspect_falling_seams(names, ps, change, good, band, cut)
    inspect_tabs(names, ps, change, good, band, cut)
    inspect_crossing_caps(names, ps, change, good, cut)
    inspect_splices(names, ps, change, good, cut)
    inspect_overlap(names, ps, change, good, band, cut, None if apply else log)
    inspect_rail_contacts(names, ps, change, good, band)
    inspect_endpoints(names, ps, change, good, band)
    inspect_three_way(names, ps, change, good, band)
    inspect_oblique_contacts(names, ps, change, good, apply)

    if transitions:
        _taper_crossings(names, ps, change)
    _terminal_edges(names, ps, change, apply)
    if not apply:
        log.extend(local_assignment_risks(names, ps))
    return ps, log


def _stacked_and_folded(names, ps, group, change):
    for i, name in enumerate(names):
        if name != "竖" or not good(ps[i]):
            continue
        for j, other in enumerate(names):
            if i == j or other not in ("竖", "撇"):
                continue
            proposal = stacked_seam(ps[i], ps[j], vertical=other == "竖")
            if proposal:
                change("竖尾与下笔起笔沿双凹角分离", [i, j], proposal, min_delta=0.01)

    for i, name in enumerate(names):
        if group(i, ["竖折", "横折钩"]):
            fixed = folded_crossing(ps[i], ps[i + 1], band(ps[i], 0))
            if fixed:
                change("折后横段与钩身贯穿复位", [i, i + 1], fixed, min_delta=0.01)
        if group(i, ["撇折", "横折钩"]):
            fixed = double_crossing(ps[i], ps[i + 1])
            if fixed:
                change("撇折与横折钩双交叉", [i, i + 1], fixed, min_delta=0.01)
        if name not in ("横折", "横折钩", "横") or not good(ps[i]):
            continue
        vertical = name != "横"
        for j, other in enumerate(names):
            if other not in (("横", "撇折") if vertical else ("竖",)):
                continue
            if not good(ps[j]) or not ps[i].intersects(ps[j]):
                continue
            for pair in notch_repairs(ps[i], ps[j], vertical):
                rule = "贯穿交点笔身补齐" if vertical else "横竖接触端平接"
                if change(rule, [i, j], pair, min_delta=0.01):
                    break


def _duplicate_entries(names, ps, group, change):
    # The first arm of a frame can contain a second copy of the cap.
    # Require a single terminal triangle and both horizontal rails at
    # the recovered joint. Never trim an interior crossing.
    for i in range(len(names) - 1):
        if not group(i, ["竖", "横折"]):
            continue
        stem, fold = ps[i : i + 2]
        overlap = stem.intersection(fold)
        if not good(overlap) or len(overlap.simplify(0.01).exterior.coords) != 4:
            continue
        x, y, X, Y = overlap.bounds
        if abs(x - fold.bounds[0]) > 0.01 or abs(Y - stem.bounds[3]) > 0.01:
            continue
        clean = fold.difference(stem)
        if good(clean) and frame_head(stem, clean) is not None:
            change("框部竖头去重", [i, i + 1], [stem, clean])

    # A flat falling stroke may include a second copy of a neighbouring
    # horizontal entry. Only split a terminal run with two parallel rails.
    # A through-crossing has ink continuing beyond the shared band.
    for i, name in enumerate(names):
        if name != "平撇" or not good(ps[i]):
            continue
        for j, other in enumerate(names):
            if not other.startswith("横") or not good(ps[j]):
                continue
            p, q = ps[i], ps[j]
            cell = p.intersection(q)
            if not good(cell) or not 0.05 < cell.area / p.area < 0.4:
                continue
            x, y, X, Y = cell.bounds
            left, low, right, high = p.bounds
            if right - X > 0.01 or not 18 < Y - y < 46 or X - x < 3 * (Y - y):
                continue
            rails = [
                (min(a[0], b[0]), a[1])
                for a, b in sides(cell)
                if abs(a[1] - b[1]) < 0.01 and abs(a[0] - b[0]) > (X - x) / 2
            ]
            if len(rails) != 2 or abs(rails[0][1] - rails[1][1]) < Y - y - 0.02:
                continue
            seam = max(rails, key=lambda r: r[1])[0]
            a = p.intersection(box(left - 1, low - 1, seam, high + 1))
            if a.intersection(q).area < 0.05 * cell.area:
                if change("flat-pie-shared-entry", [i, j], [a, q.difference(a)]):
                    break


def _inner_grid(names, ps, change):
    # When a hook has swallowed the inner grid, both counters identify
    # the right edge of the stem and the left edge of the outer upright.
    for j in range(len(names) - 3):
        if names[j : j + 4] != ["横折钩", "横", "横", "竖弯钩"]:
            continue
        hook, a, b, v = ps[j : j + 4]
        if hook.geom_type != "Polygon" or not all(good(g) for g in (a, b, v)):
            continue
        holes = sorted(
            [Polygon(r).bounds for r in hook.interiors if Polygon(r).area > 1000],
            key=lambda t: t[1],
        )
        if len(holes) != 2 or not band(v, 1):
            continue
        x, X = band(v, 1)
        y, z = band(b, 0) or (0, 0)
        u, w = band(a, 0) or (0, 0)
        (_, lo, r, hi), (_, lo2, R, H) = holes
        if not (
            y < z < u < w
            and max(
                abs(holes[0][0] - X),
                abs(holes[1][0] - X),
                abs(r - R),
                abs(lo - z),
                abs(hi - u),
                abs(lo2 - w),
                abs(a.bounds[2] - x),
                abs(b.bounds[2] - x),
            )
            < 1
        ):
            continue
        grid = box(x, y, r, H)
        change(
            "内横与竖身误归横折钩",
            [j, j + 1, j + 2, j + 3],
            [
                hook.difference(grid),
                a.union(box(x, u, r, w)),
                b.union(box(x, y, r, z)),
                v.union(box(x, y, X, H)),
            ],
        )


def _taper_crossings(names, ps, change):
    shafts = [
        j for j, name in enumerate(names) if name in ("竖", "竖钩", "撇", "竖弯") and good(ps[j])
    ]
    for i, bar in enumerate(ps):
        if not shafts or not good(bar):
            continue
        for levels in horizontal_bands(bar):
            for j in shafts:
                if i == j or not ps[i].intersects(ps[j]):
                    continue
                proposal = width_transition(ps[i], ps[j], levels)
                if proposal:
                    change("贯穿横段内按上下笔宽过渡", [i, j], proposal, min_delta=0.01)


def _terminal_edges(names, ps, change, apply):
    for i in range(len(ps)):
        spike = shared_spike(ps, i)
        if spike:
            fixed, joined, h = spike
            change("接缝尖刺沿双侧笔缘复位", [i, h], [fixed, joined], min_delta=0.001)
    if not apply:
        for ids, replacement in terminal_contacts(names, ps, set(range(len(ps))), band):
            change("接触端未沿笔缘收齐", ids, replacement, min_delta=0.01)
    for i, name in enumerate(names):
        if name not in ("横折钩", "横折") or not good(ps[i]):
            continue
        for j, n in enumerate(names):
            if n == "撇" and good(ps[j]) and ps[i].intersects(ps[j]):
                for fixed in restore_crossed_rail(ps[i], ps[j]):
                    if change("横段与撇贯穿处补齐缺口", [i, j], [fixed, ps[j]], min_delta=0.01):
                        break
