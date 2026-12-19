"""Rebuild a vertical through three parallel rails from two aligned counters."""

from itertools import pairwise

from shapely.geometry import LineString, Polygon, box
from shapely.ops import split, unary_union

from engine.joint_regions import polygons
from engine.joint_seam import solid


def divide(region):
    holes = sorted((Polygon(r) for r in region.interiors), key=lambda p: p.centroid.y)
    if len(holes) != 2 or any(not h.equals(h.envelope) for h in holes):
        return
    x, base, u, low = holes[0].bounds
    l, high, r, top = holes[1].bounds
    if x != l or r != u or not 12 < high - low < 55:
        return
    pts = list(region.exterior.coords)
    w = high - low

    def extreme(values):
        return max(values, default=None)

    left = extreme(a for a, b in pts if b == top and a < x)
    right = min((a for a, b in pts if b == low and a > u), default=None)
    if (
        left is None
        or right is None
        or not w < x - left < 4 * w
        or not w < right - u < 4 * w
    ):
        return
    bottom = extreme(b for a, b in pts if a == u and b < base)
    if bottom is None or abs(base - bottom - w) > 3:
        return
    # A middle crossbar can abut a separate outer shaft at its start.
    start = min((a for a, b in pts if b == high), default=None)
    if start is None:
        return
    end = extreme(b for a, b in pts if a == start and low < b < high)
    if end is None:
        return
    chunks = split(region, LineString([(start, end), (start, high)])).geoms
    if len(chunks) != 2:
        return
    grid, outer = sorted(chunks, key=lambda p: -len(p.interiors))
    if len(grid.interiors) != 2:
        return
    cross = grid.intersection(box(start, low, right, high))
    tip = grid.intersection(box(right, low, grid.bounds[2] + 1, top))
    mid = max(polygons(cross.union(tip)), key=lambda g: g.area, default=None)
    if mid is None:
        return
    foot = grid.intersection(box(start, bottom, u, base))
    upper = extreme(b for a, b in pts if a == left and top < b < top + 1.5 * w)
    if not upper:
        return
    stem = grid.intersection(box(left, grid.bounds[1] - 1, x, upper)).union(
        grid.intersection(box(left, upper, u, grid.bounds[3] + 1))
    )
    stem = max(polygons(stem), key=lambda g: g.area, default=None)
    if stem is None:
        return
    fold = (
        grid.difference(unary_union([stem, mid, foot]))
        .union(box(left, top, x, upper))
        .union(box(u, low, right, high))
    )
    if all(map(solid, [outer, fold, mid, foot, stem])):
        yield outer, fold, mid, foot, stem


def proposals(parts, bad, names):
    for i in sorted(bad):
        if i < 3 or names[i : i + 4] != ["横折", "横", "横", "竖"]:
            continue
        if names[i - 3 : i] != ["点", "横", "撇"] or parts[i].intersection(
            parts[i + 1]
        ).area < 0.8 * min(parts[i].area, parts[i + 1].area):
            continue
        keep = {}
        group = unary_union(parts[i - 3 : i + 4])
        for j, p in enumerate(parts):
            if j not in range(i - 3, i + 4) and p.equals(parts[i - 3]):
                group = group.difference(p)
                keep[j] = p
        chunks = sorted(polygons(group), key=lambda g: -len(g.interiors))
        if len(chunks) not in (2, 3):
            continue
        for outer, *grid in divide(chunks[0]):
            dot = min(chunks[1:], key=lambda p: p.area)
            if len(chunks) == 3:
                from engine.contact_recut import neck

                bar = max(chunks[1:], key=lambda p: p.area)
                change = keep | dict(enumerate([dot, bar, outer, *grid], i - 3))
                yield "双孔框平行笔缘复原", change
                for t in sorted(bad - set(change)):
                    other = parts[t]
                    if (
                        not solid(other)
                        or not other.touches(outer)
                        or not other.touches(bar)
                    ):
                        continue
                    for side, arm, line in neck(other, outer, 0.5, 18, 60):
                        if side.area >= other.area or not arm.touches(bar):
                            continue
                        yield "双孔框与邻笔接缝重建", change | {t: side, i - 1: arm}
                continue
            pts = list(outer.exterior.coords)
            for p, q in pairwise(pts):
                if p[1] != q[1] or abs(p[0] - q[0]) < 200:
                    continue
                a = min(p, q)
                for b in pts:
                    if not 15 < b[1] - a[1] < 48 or not 0 < b[0] - a[0] < 30:
                        continue
                    pair = split(outer, LineString([a, b])).geoms
                    if len(pair) == 2:
                        bar, pie = sorted(pair, key=lambda g: -g.centroid.y)
                        yield (
                            "双孔框平行笔缘复原",
                            keep | dict(enumerate([dot, bar, pie, *grid], i - 3)),
                        )


def stacked_frames(parts, bad, names):
    """A horizontal assigned to a lower frame leaves a T on the upper stem."""
    from engine.width_transition import band

    for i in sorted(bad):
        if (
            names[i] == "横折"
            and parts[i].geom_type == "MultiPolygon"
            and len(parts[i].geoms) == 2
        ):
            for loose in parts[i].geoms:
                if not band(loose, 0) or band(loose, 1):
                    continue
                for j in sorted(bad):
                    if (
                        names[j] == "横"
                        and j < i
                        and solid(parts[j])
                        and loose.bounds[1] > parts[j].bounds[3]
                    ):
                        for t in sorted(bad):
                            if t <= i or names[t] != "横" or not solid(parts[t]):
                                continue
                            a, b = parts[j], parts[t]
                            if (
                                a.bounds[1::2] == b.bounds[1::2]
                                and b.envelope.covers(a)
                                and 18 < b.bounds[3] - b.bounds[1] < 48
                            ):
                                yield (
                                    "贯穿横与分离横复原",
                                    {
                                        i: parts[i].difference(loose),
                                        j: loose,
                                        t: b.envelope,
                                    },
                                )
                    if (
                        names[j] == "横"
                        and solid(parts[j])
                        and loose.bounds[1] > parts[j].bounds[3]
                        and any(
                            t != j and names[t] == "横" and p.covers(parts[j])
                            for t, p in enumerate(parts)
                        )
                    ):
                        yield (
                            "重复横与分离横归位",
                            {i: parts[i].difference(loose), j: loose},
                        )
            upper, loose = sorted(parts[i].geoms, key=lambda g: -g.centroid.y)
            if upper.bounds[1] <= loose.bounds[3] - 10 or not band(loose, 0):
                continue
            for j in range(i + 1, len(parts)):
                if (
                    names[j] != "横"
                    or not solid(parts[j])
                    or parts[j].bounds[3] >= loose.bounds[1]
                ):
                    continue
                for t in range(j + 1, len(parts)):
                    if (
                        names[t] == "横折"
                        and solid(parts[t])
                        and parts[j].touches(parts[t])
                        and parts[j].bounds[0] < parts[t].bounds[0]
                    ):
                        yield (
                            "分离横段与下框复位",
                            {i: upper, j: loose, t: parts[j].union(parts[t])},
                        )
        if not i or names[i - 1 : i + 1] != ["横折", "竖"]:
            continue
        pos = i + 1
        while pos < len(names) and names[pos] == "竖":
            pos += 1
        if pos >= len(names) or names[pos] != "横":
            continue
        fold, t, bar = parts[i - 1], parts[i], parts[pos]
        if not all(map(solid, (fold, t, bar))) or bar.bounds[3] >= t.bounds[1]:
            continue
        levels = band(t, 0)
        roof = band(fold, 0)
        if not levels or not roof or levels[0] != t.bounds[1]:
            continue
        x, y, X, _ = t.bounds
        rail = box(x, y, X, levels[1])
        shaft = t.difference(rail)
        if not solid(shaft) or not t.covers(rail):
            continue
        l, b, r, _ = shaft.bounds
        if not 35 < r - l < 100 or not x < l < r < X or not b < roof[0]:
            continue
        stem = box(l, b, r, roof[0])
        head = fold.difference(stem)
        for j in range(pos + 1, len(parts)):
            if names[j] == "横" and parts[j].covers(bar):
                yield (
                    "框底横段与重复横归位",
                    {i - 1: head, i: stem, pos: rail, j: parts[j]},
                )
            if names[j] != "横折" or not solid(parts[j]):
                continue
            other = parts[j]
            if not (
                other.intersects(bar)
                and abs(bar.bounds[2] - other.bounds[0]) < 20
                or other.covers(bar)
            ):
                continue
            yield (
                "上下框横段归位",
                {i - 1: head, i: stem, pos: rail, j: other.union(bar)},
            )


def parallel_stems(parts, bad, names):
    """One horizontal absorbed a stem while another stem was split into halves."""
    from engine.width_transition import band

    for i in sorted(bad):
        if names[i] != "横" or not solid(parts[i]):
            continue
        j = i + 1
        while j < len(names) and names[j] == "竖":
            j += 1
        if j < i + 3 or not all(map(solid, parts[i + 1 : j])):
            continue
        cross = parts[i]
        levels = band(cross, 0)
        rails = band(cross, 1)
        if not levels or not rails:
            continue
        bottom, top = levels
        left, right = rails
        joint = box(left, bottom, right, top)
        if not cross.covers(joint):
            continue
        chunks = list(polygons(cross.difference(joint)))
        if len(chunks) != 4:
            continue
        arms = [p for p in chunks if p.bounds[2] <= left or p.bounds[0] >= right]
        if len(arms) != 2:
            continue
        bar = unary_union([joint, *arms])
        shafts = [p for p in chunks if p not in arms] + parts[i + 1 : j]
        for p in shafts:
            if p.bounds[1] != top:
                continue
            for q in shafts:
                if q.bounds[3] != bottom:
                    continue
                l, _, r, _ = q.bounds
                bridge = box(l, bottom, r, top)
                if not (
                    35 < r - l < 100
                    and bar.covers(bridge)
                    and p.boundary.intersection(bridge.boundary).length >= r - l - 0.01
                ):
                    continue
                stems = [
                    unary_union([p, q, bridge]),
                    unary_union([joint, *[t for t in chunks if t not in arms]]),
                ]
                stems.extend(t for t in parts[i + 1 : j] if t is not p and t is not q)
                if len(stems) != j - i - 1 or not all(
                    solid(t) and t.bounds[1] < bottom and t.bounds[3] > top
                    for t in stems
                ):
                    continue
                stems.sort(key=lambda t: t.centroid.x)
                yield "平行竖画穿横归位", dict(enumerate([bar, *stems], i))


def rectangular_frame(region, n):
    holes = sorted((Polygon(r) for r in region.interiors), key=lambda q: -q.centroid.y)
    if len(holes) != n or not all(h.equals(h.envelope) for h in holes):
        return
    left, _, right, top = holes[0].bounds
    if any(h.bounds[0] != left or h.bounds[2] != right for h in holes):
        return
    pts = list(region.exterior.coords)
    base = holes[-1].bounds[1]
    bottom = max((b for a, b in pts if a == left and b < base), default=None)
    if bottom is None or not 18 < base - bottom < 48:
        return
    bars = [box(left, b.bounds[3], right, a.bounds[1]) for a, b in pairwise(holes)] + [
        box(left, bottom, right, base)
    ]
    if not all(region.covers(b) and 18 < b.bounds[3] - b.bounds[1] < 48 for b in bars):
        return
    head = min(
        ((a, b) for a, b in pts if 18 < b - top < 48 and left < a < left + 20),
        default=None,
    )
    if head is None:
        return
    stroke = region.difference(unary_union(bars))
    arms = split(stroke, LineString([(left, top), head])).geoms
    if len(arms) == 2:
        return [*sorted(arms, key=lambda q: q.centroid.x), *bars]


def adjacent_frames(parts, bad, names):
    for n in (1, 2):
        seq = ["竖", "横折"] + ["横"] * n
        size = len(seq) * 2
        for i in range(len(parts) - size + 1):
            if names[i : i + size] != seq * 2 or not bad.intersection(
                range(i, i + size)
            ):
                continue
            zones = sorted(
                polygons(unary_union(parts[i : i + size])), key=lambda p: p.centroid.x
            )
            end = i + size
            if end < len(names) and names[end] == "横折":
                regions = list(polygons(unary_union(parts[i : end + 1])))
                if len(regions) == 3:
                    lower = min(regions, key=lambda p: p.centroid.y)
                    pair = sorted(
                        (z for z in regions if z is not lower),
                        key=lambda z: z.centroid.x,
                    )
                    if pair[0].bounds[2] < pair[1].bounds[0] and lower.bounds[3] < min(
                        z.centroid.y for z in pair
                    ):
                        cells = [rectangular_frame(z, n) for z in pair]
                        if all(cells):
                            yield (
                                "并排框与下部横折归位",
                                dict(enumerate(cells[0] + cells[1] + [lower], i)),
                            )
            if len(zones) != 2 or zones[0].bounds[2] >= zones[1].bounds[0]:
                continue
            frames = [rectangular_frame(z, n) for z in zones]
            if all(frames):
                yield "并排框按字腔复原", dict(enumerate(frames[0] + frames[1], i))
