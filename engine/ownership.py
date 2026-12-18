"""Stroke-local ownership tests. No reference glyphs, medians or character IDs.

Each observation is a proposed repartition of a small set of strokes.
Compare the union before/after so local evidence cannot add or remove ink.
"""

from collections import defaultdict

from covered_spurs import inset_seam
from bars import inspect_bars, inspect_joined_frames
from crossings import (
    inspect_splices,
    inspect_crossing_caps,
    inspect_crossings,
    inspect_falling_seams,
    inspect_tabs,
)
from overlap import inspect_overlap
from shapely.geometry import LineString, Polygon, box
from shapely.ops import polygonize, unary_union


def good(p):
    return (
        p.geom_type == "Polygon"
        and p.is_valid
        and not p.is_empty
        and all(Polygon(r).area < 20 for r in p.interiors)
    )


def sides(g):
    pts = list(g.simplify(1e-6).exterior.coords)
    return zip(pts, pts[1:])


def band(g, axis):
    # Axis 0 is horizontal. Demand two long parallel edges.
    counts = defaultdict(float)
    for u, v in sides(g):
        if u[1 - axis] == v[1 - axis]:
            counts[u[1 - axis]] += abs(u[axis] - v[axis])
    if not counts:
        return
    a = max(counts, key=counts.get)
    low, high = (18, 48) if axis == 0 else (34, 100)
    second = [v for v in counts if low < abs(a - v) < high and counts[v] > 35]
    if second:
        return sorted([a, max(second, key=counts.get)])


def cut(g, a, b):
    net = unary_union([g.boundary, LineString([a, b])])
    return [
        p
        for p in polygonize(net)
        if p.area > 1 and g.contains(p.representative_point())
    ]


def pieces(g):
    if g.geom_type == "Polygon":
        return [g]
    return [
        x for x in getattr(g, "geoms", []) if x.geom_type == "Polygon" and x.area > 1
    ]


def inspect(names, original, apply=False):
    ps = list(original)
    log = []

    def change(rule, ids, after, max_growth=2.35, min_ratio=0.51, min_delta=180):
        before = [ps[i] for i in ids]
        after = [p if good(p) else p.buffer(0) for p in after]
        if not all(good(p) for p in after):
            return False
        if any(
            not min_ratio < a.area / b.area < max_growth for a, b in zip(after, before)
        ):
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
            elif (
                0 <= v.bounds[1] - top < 185
                and v.distance(bar) < 0.01
                and label == "横"
            ):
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
                max(a[1], b[1])
                for a, b in sides(v)
                if a[0] == b[0] == X and abs(a[1] - b[1]) > 90
            ]
            if not tops:
                continue
            y = max(tops)
            for a, b in sides(v):
                l, r = sorted([a, b])
                if (
                    l[0] != x
                    or not 8 < r[0] - X < 65
                    or not 5 < r[1] - y < 64
                    or not 8 < l[1] - r[1] < 60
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
    for i in range(len(names)-2):
        if group(i, ["撇", "竖", "横折"]):
            pair = inset_seam(ps[i], ps[i+1])
            if pair:
                change("覆盖接缝毛刺归还撇", [i, i+1], pair, min_delta=.001)
    inspect_joined_frames(names, ps, change, good, band)
    inspect_bars(names, ps, change, good, band, cut)
    inspect_crossings(names, ps, change, good, band, cut)
    inspect_falling_seams(names, ps, change, good, band, cut)
    inspect_tabs(names, ps, change, good, band, cut)
    inspect_crossing_caps(names, ps, change, good, cut)
    inspect_splices(names, ps, change, good, cut)
    inspect_overlap(names, ps, change, good, band, cut, None if apply else log)
    return ps, log
