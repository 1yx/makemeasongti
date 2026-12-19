"""Recover a connected group from exposed rails and paired seam endpoints."""

from collections import defaultdict
from itertools import combinations, pairwise
from math import dist

from shapely.geometry import LineString, box
from shapely.geometry.polygon import orient
from shapely.ops import split, unary_union

from engine.contact_recut import corners_at_contact
from engine.joint_seam import solid
from engine.seam_review import through
from engine.width_transition import band


def polygons(g):
    if g.geom_type == "Polygon":
        if g.area:
            yield g
    elif hasattr(g, "geoms"):
        for child in g.geoms:
            yield from polygons(child)


def rails(g):
    """Parallel edges with exposed ink on both sides of a horizontal run."""
    spans = defaultdict(float)
    for p in polygons(g):
        for r in (p.exterior, *p.interiors):
            for a, b in zip(r.coords, list(r.coords)[1:]):
                if abs(a[1] - b[1]) < 1e-6:
                    spans[a[1]] += abs(a[0] - b[0])
    return [
        (lo, hi)
        for lo, hi in combinations(sorted(y for y in spans if spans[y] > 35), 2)
        if 18 < hi - lo < 48
    ]


def ordered_stack(parts, bad, names):
    """Only order repeated bars supported on BOTH sides of one straight shaft."""
    for i in sorted(bad):
        if names[i] != "竖" or not solid(parts[i]):
            continue
        stem = parts[i]
        xs = band(stem, 1)
        if not xs:
            continue
        l, r = xs
        _, s, _, t = stem.bounds
        js = [j for j in sorted(bad) if names[j] == "横" and parts[j].intersects(stem)]
        if not 2 <= len(js) <= 6 or any(
            names[j] not in ("横", "竖") for j in range(js[0], js[-1] + 1)
        ):
            continue
        ink = unary_union([stem, *[parts[j] for j in js]])
        if not solid(ink):
            continue
        shaft = ink.intersection(box(l, s, r, t))
        if not solid(shaft) or not stem.covers(shaft):
            continue
        arms = list(polygons(ink.difference(shaft)))
        if len(arms) != 2 * len(js):
            continue
        levels = rails(ink)
        bars = []
        for lo, hi in sorted(levels, reverse=True):
            cell = box(l, lo, r, hi)
            if not shaft.covers(cell):
                continue
            mates = [
                a
                for a in arms
                if a.boundary.intersection(cell.boundary).length >= hi - lo - 0.01
            ]
            if len(mates) != 2:
                continue
            bar = unary_union([*mates, cell])
            if solid(bar) and band(bar, 0) == [lo, hi] and through(shaft, bar):
                bars.append(bar)
        if len(bars) == len(js) and all(
            a.disjoint(b) for a, b in combinations(bars, 2)
        ):
            yield "共竖横画按高度复位", {i: shaft, **dict(zip(js, bars, strict=True))}


def restore_bars(parts, bad, names):
    for i in sorted(bad):
        if names[i] != "横":
            continue
        p = parts[i]
        for lo, hi in rails(p):
            x, y, X, Y = p.bounds
            if X - x < 100:
                continue
            strip = box(x, lo, X, hi)
            # A bar split into two wings can reclaim only ink demonstrably
            # owned at the junction. A terminating stroke stops at the rail.
            for j, q in enumerate(parts):
                if i == j or not solid(q) or not p.intersects(q):
                    continue
                if q.bounds[0] < x - 180 or q.bounds[2] > X + 180:
                    continue
                patch = q.intersection(strip)
                if not patch.area or patch.area > min(0.55 * p.area, 160 * (hi - lo)):
                    continue
                bar = p.union(patch)
                if not solid(bar) or bar.equals(p) or band(bar, 0) != [lo, hi]:
                    continue
                if through(q, bar):
                    yield "横画补齐真实交叉", {i: bar}
                else:
                    yield "横画恢复平接", {i: bar, j: q.difference(strip)}
            if not solid(p):
                continue
            # The upper edge cannot grow above the band except at the serif.
            for upper in (True, False):
                size = Y - hi if upper else lo - y
                if size < 1:
                    continue
                outside = box(x, hi if upper else y, X, Y if upper else lo)
                for extra in polygons(p.intersection(outside)):
                    if upper and extra.bounds[2] > X - (hi - lo):
                        continue
                    if extra.area > 0.4 * p.area:
                        continue
                    flat = p.difference(extra)
                    if not solid(flat):
                        continue
                    for j, q in enumerate(parts):
                        if j == i or not solid(q) or not q.intersects(extra):
                            continue
                        if not q.buffer(0.001).covers(extra):
                            continue
                        yield "横缘与接触端联合收齐", {i: flat, j: q.difference(flat)}


def paired_seams(parts, bad, names):
    for i, j in combinations(sorted(bad), 2):
        a, b = parts[i], parts[j]
        if not a.intersects(b):
            continue
        ink = a.union(b)
        if not solid(ink) or through(a, b):
            continue
        duplicate = a.equals(b)
        if duplicate and names[i] == names[j]:
            continue
        points = list(corners_at_contact(ink, a, b, 110))
        if duplicate:
            # A shallow concave transition is common at a grazing contact.
            ring = list(orient(ink, 1).exterior.coords)[:-1]
            for a, u, b in zip(ring[-1:] + ring[:-1], ring, ring[1:] + ring[:1]):
                turn = (u[0] - a[0]) * (b[1] - u[1]) - (u[1] - a[1]) * (b[0] - u[0])
                if turn < -0.08 * dist(a, u) * dist(b, u) and u not in points:
                    points.append(u)
        if len(points) > 24:
            continue
        for u, v in combinations(points, 2):
            if not 1 < dist(u, v) < 145:
                continue
            seam = LineString([u, v])
            if not ink.contains(seam):
                continue
            pieces = list(split(ink, seam).geoms)
            if len(pieces) != 2 or min(p.area for p in pieces) < 0.06 * ink.area:
                continue
            for x, y in (pieces, pieces[::-1]):
                if not duplicate and (
                    x.intersection(a).area < 0.55 * a.area
                    or y.intersection(b).area < 0.55 * b.area
                ):
                    continue
                yield "双侧凹角重连", {i: x, j: y}


def alternatives(parts, bad, names):
    yield from restore_projections(parts, bad, names)
    yield from ordered_stack(parts, bad, names)
    yield from parallel_slots(parts, bad, names)
    yield from joint_bands(parts, bad, names)
    yield from restore_bars(parts, bad, names)
    yield from paired_seams(parts, bad, names)


def joint_bands(parts, bad, names):
    """Fit the horizontal interior, leaving both caps in place. At a
    three-way junction clip the ending arm but keep the through stroke whole."""
    for i in sorted(bad):
        if names[i] not in ("横", "横折钩", "竖折", "撇折", "横折", "竖折折钩"):
            continue
        p = parts[i]
        for lo, hi in rails(p):
            runs = [
                sorted((a[0], b[0]))
                for poly in polygons(p)
                for a, b in zip(poly.exterior.coords, list(poly.exterior.coords)[1:])
                if a[1] == b[1] and a[1] in (lo, hi) and abs(a[0] - b[0]) > 10
            ]
            if len(runs) < 2:
                continue
            x = min(r[0] for r in runs) + (hi - lo) * 0.5
            X = max(r[1] for r in runs) - (hi - lo) * 0.5
            if X - x < 100:
                continue
            core = box(x, lo, X, hi)
            if core.difference(p).area > 0.35 * core.area:
                continue
            # A bump between two collinear runs belongs to the neighbor
            # if subtracting it leaves a flat, connected edge.
            options = [p]
            for y in (lo, hi):
                ends = sorted(
                    [
                        tuple(sorted((a[0], b[0])))
                        for poly in polygons(p)
                        for a, b in zip(
                            poly.exterior.coords, list(poly.exterior.coords)[1:]
                        )
                        if a[1] == b[1] == y and abs(a[0] - b[0]) > 10
                    ]
                )
                for (_, u), (v, _) in pairwise(ends):
                    if not 0 < v - u < 180:
                        continue
                    outside = box(
                        u, y if y == hi else y - 160, v, y + 160 if y == hi else y
                    )
                    piece = p.intersection(outside)
                    if piece.area and piece.area < 0.35 * p.area:
                        options.append(p.difference(outside))
            for base in options:
                bar = base.union(core)
                if not solid(bar) or band(bar, 0) != [lo, hi]:
                    continue
                change = {i: bar}
                for j, q in enumerate(parts):
                    if j == i or not q.intersects(core) or not solid(q):
                        continue
                    overlap = q.intersection(core)
                    if overlap.area < 0.01 or through(q, bar):
                        continue
                    if q.bounds[1] < lo - 1 and q.bounds[3] > hi + 1:
                        continue
                    cut = q.difference(core)
                    if not solid(cut) or cut.area < 0.65 * q.area:
                        continue
                    change[j] = cut
                if len(change) > 4 or (len(change) == 1 and bar.equals(p)):
                    continue
                if any(
                    abs(g.area - parts[t].area) > 0.4 * parts[t].area
                    for t, g in change.items()
                ):
                    continue
                yield "平行横缘与相邻端部联合重建", change


def reassemble(groups):
    """One extra detached shard can be joined only along a shared edge."""
    for i, a in enumerate(groups):
        for j in range(i):
            b = groups[j]
            if a.boundary.intersection(b.boundary).length < 8:
                continue
            merged = a.union(b)
            if solid(merged):
                yield [p for h, p in enumerate(groups) if h not in (i, j)] + [merged]


def parallel_slots(parts, bad, names):
    """Anchor a short, uninterrupted run of failed slots on aligned rails.
    Only the ordering of a single overlapping stack is determined here.
    """
    from itertools import permutations

    ids = sorted(bad)
    if not 2 <= len(ids) <= 5 or ids[-1] - ids[0] + 1 != len(ids):
        return
    groups = [g for i in ids for g in polygons(parts[i])]
    if not all(map(solid, groups)):
        return
    if len(groups) == len(ids):
        options = [groups]
    elif len(groups) == len(ids) + 1:
        options = reassemble(groups)
    else:
        return
    for group in options:
        for axis, name in enumerate(("横", "竖")):
            slots = [i for i in ids if names[i] == name]
            if len(slots) < 2:
                continue
            candidates = []
            for j, g in enumerate(group):
                pair = band(g, axis)
                if not pair:
                    continue
                start, end = g.bounds[axis], g.bounds[axis + 2]
                if end - start < 2.4 * (pair[1] - pair[0]):
                    continue
                if g.area > 1.45 * (end - start) * (pair[1] - pair[0]):
                    continue
                if g.bounds[3 - axis] - g.bounds[1 - axis] > 3.8 * (pair[1] - pair[0]):
                    continue
                candidates.append((sum(pair) / 2, j, start, end))
            if len(candidates) != len(slots):
                continue
            candidates.sort(reverse=not axis)
            overlap = min(r[3] for r in candidates) - max(r[2] for r in candidates)
            if overlap < 0.6 * min(r[3] - r[2] for r in candidates):
                continue
            ordered = [group[j] for _, j, _, _ in candidates]
            if any(not a.disjoint(b) for a, b in combinations(ordered, 2)):
                continue
            rest = [g for g in group if g not in ordered]
            remaining = [i for i in ids if i not in slots]
            if len({names[i] for i in remaining}) != len(remaining):
                continue
            for others in permutations(rest):
                yield (
                    "同向平行笔段按空间顺序重组",
                    dict(zip(slots + remaining, ordered + list(others), strict=True)),
                )


def aligned_guides(parts, names, ids, guides):
    """Re-anchor misplaced straight guides to the ordered shaft, in pen direction."""
    fixed = list(guides)
    for i in ids:
        if names[i] not in ("横", "竖"):
            continue
        line = LineString(guides[i])
        p = parts[i]
        if line.length and p.intersection(line).length >= 0.75 * line.length:
            continue
        axis = int(names[i] == "竖")
        levels = band(p, axis)
        if not levels:
            continue
        center = sum(levels) / 2
        x, y, X, Y = p.bounds
        segment = LineString(
            [(center, Y), (center, y)] if axis else [(x, center), (X, center)]
        )
        run = segment.intersection(p)
        if run.geom_type != "LineString" or run.length < 0.8 * segment.length:
            continue
        import numpy as np

        fixed[i] = np.array(
            sorted(run.coords, key=lambda q: q[axis], reverse=bool(axis))
        )
    return fixed


def restore_projections(parts, bad, names):
    """Reconnect the two exposed ends of an arm across a true crossing."""
    from shapely.geometry import Polygon

    from engine.region_retry import patch_edges

    for i in sorted(bad):
        p = parts[i]
        if not solid(p) or names[i] not in ("撇", "竖", "横"):
            continue
        for trimmed, cap in patch_edges(p):
            if trimmed.area >= p.area:
                continue
            for j, q in enumerate(parts):
                if i == j or not solid(q) or not p.intersects(q):
                    continue
                if names[i] == "横" and names[j] == "竖" and through(trimmed, q):
                    if (
                        cap.intersection(q).area > 0.5 * cap.area
                        and cap.difference(q).area > 0.001
                    ):
                        joined = q.union(cap)
                        if (
                            joined.geom_type == "Polygon"
                            and sum(Polygon(r).area for r in joined.interiors) < 0.001
                        ):
                            yield (
                                "贯穿竖身补齐横缘外侧缺口",
                                {i: trimmed, j: Polygon(joined.exterior)},
                            )
                    continue
                if (
                    names[i] == "撇"
                    and names[j] == "竖弯钩"
                    and cap.boundary.intersection(q.boundary).length > 10
                ):
                    yield "撇缘归还竖钩起笔", {i: trimmed, j: q.union(cap)}
                if not 1 < q.distance(cap) < 100 or cap.area < 100:
                    continue
                seam = p.intersection(q)
                if seam.geom_type != "LineString" or not 10 < seam.length < 150:
                    continue
                if names[i] == "竖" and names[j] == "横":
                    # Use the two cut faces, leaving the tip untouched.
                    cut = trimmed.intersection(cap)
                    if cut.length < 5:
                        continue
                    bridge = seam.union(cut).convex_hull
                    if bridge.difference(trimmed).area > 0.001:
                        continue
                    joined = unary_union([q, bridge, cap])
                    if solid(joined) and through(trimmed, joined):
                        yield "贯穿横段连接两侧切面", {i: trimmed, j: joined}
                if names[i] != "撇" or not names[j].startswith("竖"):
                    continue
                l, y, r, t = cap.bounds
                u, v = sorted((seam.coords[0], seam.coords[-1]))
                if abs(l - u[0]) > 0.01 or not l < r < v[0] or y <= u[1]:
                    continue
                # Continue the sloped entry across the part hidden by the pie.
                top = max(cap.exterior.coords, key=lambda a: a[1])
                shoulder = max(cap.exterior.coords)
                if abs(top[0] - l) > 0.01 or shoulder[1] >= t:
                    continue
                slope = (shoulder[1] - t) / (r - l)
                # A bridge ending past the shaft may have left a wedge
                # on the stem. Rejoin the diagonal at the actual right rail.
                xs = band(q, 1)
                if xs and r < xs[1] < v[0] and abs(xs[0] - l) < 0.1:
                    x = xs[1]
                    z = max(
                        (a for a in q.exterior.coords if abs(a[0] - x) < 0.01),
                        key=lambda a: a[1],
                        default=None,
                    )
                    if z and z[1] < v[1]:
                        tri = Polygon([u, v, z])
                        # Intersect the sloped serif with the top edge of the
                        # adjoining fold, and restore the lower corner to the pie.
                        if j + 1 < len(parts) and names[j + 1] == "横折" and slope < 0:
                            fold = parts[j + 1]
                            levels = band(fold, 0) if solid(fold) else None
                            if levels and abs(levels[0] - z[1]) < 0.1:
                                outer = (l + (levels[1] - t) / slope, levels[1])
                                if x <= outer[0] < v[0]:
                                    stem = q.difference(tri).union(
                                        Polygon([u, top, shoulder, outer, z])
                                    )
                                    if solid(stem):
                                        wedge = Polygon([z, outer, v])
                                        yield (
                                            "按框横上下缘还原穿撇竖头",
                                            {
                                                i: trimmed,
                                                j: stem,
                                                j + 1: fold.union(
                                                    wedge.difference(trimmed)
                                                ),
                                            },
                                        )
                        head = Polygon([u, top, shoulder, (x, t + slope * (x - l)), z])
                        if head.is_valid and tri.difference(q).area < 0.001:
                            yield (
                                "穿撇竖头沿竖身重接",
                                {
                                    i: trimmed.union(tri),
                                    j: q.difference(tri).union(head),
                                },
                            )
                for x in (v[0], q.bounds[2]):
                    h = t + slope * (x - l)
                    if x - l > 125 or h < v[1] - 0.01:
                        continue
                    patch = Polygon([u, top, shoulder, (x, h), v])
                    if not patch.is_valid or patch.difference(p).area > 0.001:
                        continue
                    joined = q.union(patch)
                    if solid(joined) and through(trimmed, joined):
                        for clean, spike in patch_edges(trimmed):
                            if clean.area < trimmed.area and any(
                                h not in (i, j)
                                and spike.difference(other).area < 0.001
                                and through(clean, other)
                                for h, other in enumerate(parts)
                            ):
                                yield (
                                    "穿撇竖头与相邻交叉同时复位",
                                    {i: clean, j: joined},
                                )
                        yield "穿撇竖头按原字斜边延伸", {i: trimmed, j: joined}
