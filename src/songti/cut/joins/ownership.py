"""Stroke-local ownership tests. No reference glyphs, medians or character IDs.

Each observation is a proposed repartition of a small set of strokes.
Compare the union before/after so local evidence cannot add or remove ink.
"""

from shapely.geometry import LineString, Polygon, box
from shapely.ops import polygonize, unary_union

from songti.cut.features.width_transition import band, horizontal_bands, sides, stacked_seam
from songti.cut.features.width_transition import recover as width_transition
from songti.cut.joins.covered_spurs import inset_seam, shared_spike
from songti.cut.joins.crossings import (
    inspect_crossing_caps,
    inspect_crossings,
    inspect_falling_seams,
    inspect_splices,
    inspect_tabs,
)
from songti.cut.joins.fold_contacts import (
    double_crossing,
    folded_crossing,
    notch_repairs,
    restore_crossed_rail,
)
from songti.cut.joins.overlap import inspect_overlap
from songti.cut.joins.topology import frame_head
from songti.cut.retrieval.bars import inspect_bars, inspect_joined_frames
from songti.cut.retrieval.operand_edges import water_contact


def good(p):
    return (
        p.geom_type == "Polygon"
        and p.is_valid
        and not p.is_empty
        and all(Polygon(r).area < 20 for r in p.interiors)
    )


def cut(g, a, b):
    net = unary_union([g.boundary, LineString([a, b])])
    return [p for p in polygonize(net) if p.area > 1 and g.contains(p.representative_point())]


def pieces(g):
    if g.geom_type == "Polygon":
        return [g]
    return [x for x in getattr(g, "geoms", []) if x.geom_type == "Polygon" and x.area > 1]


def inspect(names, original, apply=False, *, transitions=True):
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
    for h, label in enumerate(names):
        bar = ps[h]
        if label not in ("横", "横折") or not good(bar):
            continue
        pair = band(bar, 0)
        if not pair:
            continue
        bottom, top = pair
        # A cap may be attached to the middle of a bar while the aligned
        # vertical terminates exactly at its opposite side.
        for j in range(max(0, h - 4), min(len(ps), h + 5)):
            if names[j] != "竖" or not good(ps[j]):
                continue
            v = ps[j]
            vb = band(v, 1)
            if not vb:
                continue
            x, X = vb
            if x - bar.bounds[0] < 65 or bar.bounds[2] - X < 80:
                continue
            if abs(v.bounds[3] - bottom) < 1:
                base = top
            elif 0 <= v.bounds[1] - top < 185 and v.distance(bar) < 0.01 and label == "横":
                base = top
            else:
                continue
            if not any(
                abs(u[0] - x) < 1
                and abs(w[0] - x) < 1
                and abs(u[1] - w[1]) > 24
                and min(u[1], w[1]) == base
                for u, w in sides(bar)
            ):
                continue
            above = pieces(bar.intersection(box(-200, base, 1200, 1100)))
            for cap in above:
                a, y, b, Y = cap.bounds
                if abs(a - x) > 1 or not X - 1 <= b <= X + 55 or not 35 < Y - top < 198:
                    continue
                if not any(
                    abs(u[0] - X) < 1 and abs(w[0] - X) < 1 and min(u[1], w[1]) == base
                    for u, w in sides(cap)
                ):
                    continue
                bridge = box(x, bottom, X, top) if v.bounds[3] <= bottom + 1 else cap
                # A jagged seam can leave a small spur beneath the baseline.
                newbar = bar.difference(cap)
                if v.bounds[3] <= bottom + 1:
                    seam = box(x, bottom - 24, X, bottom)
                    if seam.difference(bar.union(v)).area < 0.01:
                        newbar = newbar.difference(seam)
                        bridge = bridge.union(seam)
                if change(
                    "竖笔端部误归横画",
                    [h, j],
                    [newbar, unary_union([v, bridge, cap])],
                ):
                    break
        if label != "横":
            continue
        # A diagonal foot with a flat head adjoining the underside of a bar.
        if group(h, ["横", "撇折"]):
            foot = ps[h + 1]
            for cap in pieces(bar.intersection(box(-200, -200, 1200, bottom))):
                a, y, b, Y = cap.bounds
                if (
                    22 < bottom - y < 90
                    and 45 < b - a < 135
                    and a > bar.bounds[0] + 60
                    and b < bar.bounds[2] - 60
                    and foot.boundary.intersection(cap.boundary).length > 25
                ):
                    change(
                        "撇折笔头误归横画",
                        [h, h + 1],
                        [bar.difference(cap), foot.union(cap)],
                    )
        # Horizontal interrupted by a crossing stem. Its missing left arm
        # is on a 撇, with two long edges at the exact same levels.
        if h and group(h - 1, ["撇", "横"]):
            p = ps[h - 1]
            right = p.bounds[2]
            left = bar.bounds[0]
            if (
                30 < left - right < 105
                and abs(p.bounds[3] - top) > 65
                and p.bounds[1] < bottom - 40
            ):
                ends = []
                for y in (bottom, top):
                    choices = [
                        min(a[0], b[0])
                        for a, b in sides(p)
                        if a[1] == b[1] == y
                        and abs(max(a[0], b[0]) - right) < 0.02
                        and abs(a[0] - b[0]) > 55
                    ]
                    if choices:
                        ends.append(min(choices))
                if len(ends) == 2 and abs(ends[0] - ends[1]) < 36:
                    stem = box(right, bottom, left, top)
                    for t in range(h + 1, min(h + 4, len(ps))):
                        if (
                            names[t] not in ("竖", "撇")
                            or not good(ps[t])
                            or stem.difference(ps[t]).area > 0.01
                        ):
                            continue
                        wing = Polygon(
                            [
                                (ends[0], bottom),
                                (right, bottom),
                                (right, top),
                                (ends[1], top),
                            ]
                        )
                        change(
                            "横画左段误归撇",
                            [h - 1, h, t],
                            [p.difference(wing), unary_union([bar, stem, wing]), ps[t]],
                        )
                        break
        # A short horizontal inside a hook should reach its long upright.
        for j in range(max(0, h - 3), h):
            if names[j] != "横折钩" or not good(ps[j]):
                continue
            hook = ps[j]
            right = bar.bounds[2]
            if not 80 < hook.bounds[2] - right < 380 or hook.bounds[3] < top + 60:
                continue
            edges = []
            for y in (bottom, top):
                opts = [
                    max(a[0], b[0])
                    for a, b in sides(hook)
                    if a[1] == b[1] == y
                    and abs(min(a[0], b[0]) - right) < 5
                    and abs(a[0] - b[0]) > 50
                ]
                if opts:
                    edges.append(max(opts))
            if (
                len(edges) == 2
                and abs(edges[0] - edges[1]) < 1
                and 42 < hook.bounds[2] - edges[0] < 144
            ):
                strip = box(right - 8, bottom, edges[0], top)
                change(
                    "内横末段误归横折钩",
                    [h, j],
                    [bar.union(strip), hook.difference(strip)],
                )
    for i in range(len(names)):
        # A 捺 may duplicate an entire vertical strip at its beginning.
        if names[i] == "捺" and good(ps[i]):
            foot = ps[i]
            for j in range(max(0, i - 3), i):
                if names[j] != "竖" or not good(ps[j]):
                    continue
                v = ps[j]
                vb = band(v, 1)
                if not vb:
                    continue
                x, X = vb
                if (
                    abs(foot.bounds[0] - x) > 1
                    or foot.bounds[2] < X + 140
                    or foot.bounds[3] > v.bounds[3] - 60
                ):
                    continue
                if foot.intersection(v).area < 0.12 * foot.area:
                    continue
                clean = foot.intersection(box(X, -200, 1200, 1100)).buffer(0)
                if (
                    good(clean)
                    and clean.bounds[3] < foot.bounds[3] - 40
                    and clean.bounds[1] == foot.bounds[1]
                ):
                    change("捺笔头重复覆盖竖身", [i, j], [clean, v])
        # A 平撇 continuing left across the top of a 竖提. Join the two
        # actual corners of the upright instead of cutting midway along it.
        if group(i, ["平撇", "竖提"]):
            p, v = ps[i : i + 2]
            vb = band(v, 1)
            if not vb or p.distance(v) > 0.001:
                continue
            x, X = vb
            if p.bounds[0] - X < 100:
                continue
            tops = [
                max(a[1], b[1]) for a, b in sides(v) if a[0] == b[0] == X and abs(a[1] - b[1]) > 90
            ]
            if not tops:
                continue
            y = max(tops)
            for a, b in sides(v):
                left_side, r = sorted([a, b])
                if (
                    left_side[0] != x
                    or not 8 < r[0] - X < 65
                    or not 5 < r[1] - y < 64
                    or not 8 < left_side[1] - r[1] < 60
                ):
                    continue
                pair = cut(v.union(p), (X, y), r)
                if len(pair) == 2:
                    change(
                        "平撇末段误归竖提",
                        [i, i + 1],
                        sorted(pair, key=lambda g: -g.centroid.y),
                    )
                    break
        # When the left side of a frame passes through a diagonal, the cap
        # is above the diagonal. A single shared edge would truncate it.
        if group(i, ["撇", "竖", "横折"]):
            p, v, q = ps[i : i + 3]
            vb = band(v, 1)
            if not vb or p.distance(v) > 0.01:
                continue
            x, X = vb
            if q.bounds[3] < v.bounds[3] + 40 or v.bounds[1] > q.bounds[1] + 40:
                continue
            for a, b in sides(p):
                low, high = sorted([a, b], key=lambda u: u[1])
                if low[0] != x or high[0] != x or not 38 < high[1] - low[1] < 125:
                    continue
                if not 30 < high[1] - v.bounds[3] < 130:
                    continue
                tips = [
                    u
                    for u, w in sides(p)
                    if w == high and 35 < u[0] - x < 100 and 10 < high[1] - u[1] < 45
                ]
                tips += [
                    w
                    for u, w in sides(p)
                    if u == high and 35 < w[0] - x < 100 and 10 < high[1] - w[1] < 45
                ]
                stem = [
                    max(u[1], w[1])
                    for u, w in sides(v)
                    if u[0] == w[0] == X and abs(w[1] - u[1]) > 90
                ]
                if not tips or not stem:
                    continue
                tip = tips[0]
                if not 30 < tip[1] - low[1] < 105:
                    continue
                cap = Polygon([low, high, tip])
                cover = Polygon(
                    [
                        (x, v.bounds[1] + 50),
                        (x, high[1]),
                        tip,
                        (X, max(stem)),
                        (X, v.bounds[1] + 50),
                    ]
                )
                if change(
                    "穿撇的竖笔缺少上端",
                    [i, i + 1],
                    [p.difference(cap), v.union(cover)],
                ):
                    break
    for i in range(len(names) - 2):
        if group(i, ["撇", "竖", "横折"]):
            pair = inset_seam(ps[i], ps[i + 1])
            if pair:
                change("覆盖接缝毛刺归还撇", [i, i + 1], pair, min_delta=0.001)
    for i in range(len(names)):
        if group(i, ["提", "横撇", "捺"]):
            for fixed in water_contact(ps[i], ps[i + 2]):
                if change("提捺短接缝", [i, i + 2], fixed, max_growth=3):
                    break
    inspect_joined_frames(names, ps, change, good, band)
    inspect_bars(names, ps, change, good, band, cut)
    inspect_crossings(names, ps, change, good, band, cut)
    inspect_falling_seams(names, ps, change, good, band, cut)
    inspect_tabs(names, ps, change, good, band, cut)
    inspect_crossing_caps(names, ps, change, good, cut)
    inspect_splices(names, ps, change, good, cut)
    inspect_overlap(names, ps, change, good, band, cut, None if apply else log)
    from songti.cut.joins.contact_recut import (
        inspect_endpoints,
        inspect_oblique_contacts,
        inspect_rail_contacts,
        inspect_three_way,
        terminal_contacts,
    )

    inspect_rail_contacts(names, ps, change, good, band)
    inspect_endpoints(names, ps, change, good, band)
    inspect_three_way(names, ps, change, good, band)
    inspect_oblique_contacts(names, ps, change, good, apply)
    # The final audit reads native ink corners, never these proposals.
    if transitions:
        shafts = [
            j
            for j, name in enumerate(names)
            if name in ("竖", "竖钩", "撇", "竖弯") and good(ps[j])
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
    if not apply:
        log.extend(local_assignment_risks(names, ps))
    return ps, log


def local_assignment_risks(names, parts):
    """Detect inconsistent local assignments without guessing a replacement."""
    from itertools import combinations

    from songti.cut.joins.seam_review import shared_edges

    def hit(rule, i, j):
        return {"rule": rule, "strokes": [i + 1, j + 1], "area": 0}

    bars = [i for i, n in enumerate(names) if n == "横" and good(parts[i])]
    for i, j in combinations(bars, 2):
        a, b = parts[i], parts[j]
        x, y, X, Y = a.bounds
        u, v, U, V = b.bounds
        # Two nested horizontal runs in one column, both ending on stems.
        # A detached right column or a bottom enclosure is not evidence.
        if (
            min(Y - y, V - v) > 0
            and v - Y > 2 * max(Y - y, V - v)
            and abs(x - u) < 0.2 * (X - x)
            and U - X > Y - y
            and X - x > 3 * (Y - y)
            and U - u > 3 * (V - v)
            and min(a.area / a.envelope.area, b.area / b.envelope.area) > 0.90
        ):

            def seated(p):
                _, lo, right, hi = p.bounds
                face = LineString([(right, lo), (right, hi)])
                return any(
                    n == "竖" and q.boundary.buffer(0.05).covers(face)
                    for n, q in zip(names, parts, strict=True)
                    if not q.is_empty
                )

            if seated(a) and seated(b):
                yield hit("同列横画上下次序颠倒", i, j)

    for j in range(1, len(parts)):
        i = j - 1
        a, b = parts[i], parts[j]
        if not good(b):
            continue
        x, y, X, Y = b.bounds
        if names[j] == "横" and a.geom_type == "MultiPolygon" and X - x > 4 * (Y - y):
            # The preceding disconnected outline owns an entire long bar
            # above this one, while the next supposed bar runs diagonally.
            if (
                j + 1 < len(parts)
                and names[j + 1] == "横"
                and good(parts[j + 1])
                and any(
                    p.bounds[3] > Y + 2 * (Y - y) and p.bounds[0] < x and p.bounds[2] > X
                    for p in a.geoms
                )
            ):
                left_side, d, r, t = parts[j + 1].bounds
                if r - left_side < 2 * (t - d) and t <= Y:
                    yield hit("断裂邻笔占用上方横画", i, j)
        if not good(a):
            continue
        if names[i] == "撇" and names[j] == "捺" and a.touches(b):
            # A branch above the seam continues the missing upper arm.
            for edge in shared_edges(a, b):
                left_side, d, r, t = edge.bounds
                if not (
                    abs(Y - t) < 0.1
                    and d > y
                    and 0 < r - left_side < t - d
                    and t - d > 0.12 * (Y - y)
                ):
                    continue
                level = t + 0.3 * (Y - y)
                slices = a.intersection(
                    LineString([(a.bounds[0] - 1, level), (a.bounds[2] + 1, level)])
                )
                runs = sorted(
                    q.bounds
                    for q in getattr(slices, "geoms", [slices])
                    if q.geom_type == "LineString" and q.length > 0.08 * (Y - y)
                )
                if len(runs) == 2 and runs[0][2] < left_side and runs[1][0] < r < runs[1][2]:
                    yield hit("撇捺交叉上支错分", i, j)
                    break
        if names[i] == "竖" and names[j] in ("横折", "横折钩") and a.touches(b):
            # The shared diagonal leaves a triangular spur above the fold's
            # top horizontal rail. Verify both rails and the native corner.
            for edge in shared_edges(a, b):
                left_side, d, r, t = edge.bounds
                w = a.bounds[2] - a.bounds[0]
                if not (
                    w > 0
                    and abs(t - a.bounds[3]) < 0.05
                    and abs(r - a.bounds[2]) < 0.05
                    and 0.72 * w < r - left_side <= w
                    and 0.65 * w < t - d < 1.3 * w
                ):
                    continue
                for u, v in b.simplify(0.05).exterior.coords:
                    if (
                        r < u < r + 0.3 * w
                        and 0.25 * w < v - d < 0.7 * w
                        and 0.25 < (t - v) / (u - left_side) < 0.65
                        and b.boundary.buffer(0.05).covers(
                            LineString([(left_side, t), (u, v), (u + w, v)])
                        )
                    ):
                        yield hit("竖头斜桥侵入横折起笔", i, j)
                        break

    for i, (name, p) in enumerate(zip(names, parts, strict=True)):
        if name != "撇折" or not good(p):
            continue
        # A pointed vertical fragment above the slant duplicates stem ink.
        coords = list(p.simplify(0.05).exterior.coords)[:-1]
        top = max(range(len(coords)), key=lambda j: coords[j][1])
        tip = coords[top]
        a, b = sorted([coords[top - 1], coords[(top + 1) % len(coords)]])
        if not (
            abs(tip[0] - a[0]) < 0.05
            and 0 < b[0] - a[0] < 0.75 * (tip[1] - a[1])
            and abs(a[1] - b[1]) < 0.2 * (tip[1] - a[1])
        ):
            continue
        spur = Polygon([a, b, tip])
        for j, (n, q) in enumerate(zip(names, parts, strict=True)):
            if (
                n == "竖"
                and good(q)
                and tip[1] - a[1] > 0.35 * (q.bounds[2] - q.bounds[0])
                and q.intersection(spur).area > 0.25 * spur.area
            ):
                yield hit("撇折起笔重复竖缘尖角", j, i)
                break
