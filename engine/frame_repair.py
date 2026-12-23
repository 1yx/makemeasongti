"""Recover frame, rail and sweep boundaries from neighbouring contour junctions."""

from itertools import combinations, pairwise

from shapely.geometry import Point, Polygon, box

from engine.joint_regions import polygons, rails
from engine.joint_seam import solid
from engine.width_transition import band


def rejoin(parts, bad, names):
    from shapely.ops import unary_union

    from engine.partition_search import continuous_sweep

    for i in sorted(bad):
        p = parts[i]
        if not solid(p):
            continue
        x, y, X, Y = p.bounds
        if names[i] == "竖":
            levels = rails(p)
            if i and names[i - 1] == "横折":
                seam = p.boundary.intersection(parts[i - 1].boundary)
                if seam is not None and seam.length and seam.bounds[3] == Y and 20 < Y - seam.bounds[1] < 40:
                    levels.append((seam.bounds[1], Y))
            for lo, hi in levels:
                if y == lo and hi < Y and p.covers(box(x, lo, X, hi)):
                    # A T-shaped candidate holds the bar of the upper frame.
                    # Two later half-bars belong to one lower crossing.
                    for j, k in zip(
                        range(i + 1, len(parts) - 1), range(i + 2, len(parts))
                    ):
                        if names[j : k + 1] != ["横", "横"]:
                            continue
                        l, r = parts[j], parts[k]
                        if not solid(l) or not solid(r):
                            continue
                        h = band(l, 0)
                        if not h or h != band(r, 0) or h[1] >= y:
                            continue
                        a, b = l.bounds[2], r.bounds[0]
                        if not 30 < b - a < 95:
                            continue
                        bridge = box(a, h[0], b, h[1])
                        spanning = {
                            t: q for t, q in enumerate(parts) if q.covers(bridge)
                        }
                        if not spanning:
                            continue
                        rr = r.union(box(a - 25, h[0], b + 25, h[1])).union(l)
                        bar = box(x, lo, X, hi)
                        yield (
                            "框底横归位并续接下横",
                            {**spanning, i: p.difference(bar), j: bar, k: rr},
                        )
                if i > 0 and names[i - 1] == "横折" and hi == Y and lo > y:
                    cap = p.intersection(box(x, lo, X, hi)).buffer(0)
                    if parts[i - 1].touches(cap):
                        yield (
                            "斜竖顶横归还横折",
                            {i: p.difference(cap), i - 1: parts[i - 1].union(cap)},
                        )
        if i < 1 or names[i - 1 : i + 2] != ["横折", "横", "平撇"]:
            continue
        frame, sweep = parts[i - 1], parts[i + 1]
        if not solid(sweep) or not solid(frame):
            continue
        v = band(frame, 1)
        h = band(sweep, 0)
        if not h or not v or abs(h[1] - y) > 0.01:
            continue
        bar = box(
            min(x for x, y in sweep.exterior.coords if y == h[1]), h[0], v[0], h[1]
        )
        if bar.difference(sweep).area > 0.001:
            continue
        lower = list(polygons(sweep.difference(bar)))
        if len(lower) != 2:
            continue
        leg, stub = sorted(lower, key=lambda q: q.centroid.x)
        base = sorted(q for q in leg.exterior.coords if q[1] == h[0])
        top = sorted(q for q in p.exterior.coords if q[1] == y)
        if len(base) < 2 or len(top) < 2 or not continuous_sweep(leg, p, base, top):
            continue
        wedge = Polygon([base[0], base[-1], top[-1], top[0]])
        if bar.covers(wedge) and stub.bounds[0] >= v[0]:
            yield (
                "框内分离横画与贯穿撇",
                {i - 1: frame.union(stub), i: bar, i + 1: unary_union([leg, wedge, p])},
            )


def reset_rail(parts, bad, names):
    """Remove a notch only inside a verified through crossing."""
    from engine.seam_review import through

    for i in sorted(bad):
        p = parts[i]
        if names[i] != "横" or not solid(p):
            continue
        h = band(p, 0)
        if not h:
            continue
        lo, hi = h
        pts = list(p.simplify(0.01).exterior.coords)[:-1]
        for t, b in enumerate(pts):
            a, c = sorted((pts[t - 1], pts[(t + 1) % len(pts)]))
            if not (
                a[1] == hi
                and a[0] == b[0]
                and 1 < hi - b[1] < 0.35 * (hi - lo)
                and c[1] >= hi
                and c[0] > a[0]
            ):
                continue
            peak = max(pts, key=lambda q: q[1])
            if peak[1] <= c[1] or peak[0] <= c[0]:
                continue
            d = c[0] - (peak[0] - c[0]) * (c[1] - hi) / (peak[1] - c[1])
            if d <= a[0]:
                continue
            replacement = Polygon([(d, hi) if q == b else q for q in p.exterior.coords])
            if not solid(replacement):
                continue
            patch = p.symmetric_difference(replacement)
            if any(
                q.covers(patch) and through(q, p)
                for j, q in enumerate(parts)
                if names[j] == "竖"
            ):
                yield "交叉内横缘拉齐", {i: replacement}


def isolate_cap(parts, bad, names):
    """Split an attached dot at the concave vertices on either side of a neck."""
    from math import dist

    from shapely.geometry import LineString
    from shapely.ops import split

    for i in sorted(bad):
        if not parts[i].is_empty or names[i] not in ("捺", "点", "平点"):
            continue
        for j in sorted(bad):
            p = parts[j]
            if names[j] not in ("横", "竖折", "横钩") or not solid(p):
                continue
            pts = list(p.simplify(0.4).exterior.coords)[:-1]
            concave = [
                v
                for t, v in enumerate(pts)
                if Polygon([pts[t - 1], v, pts[(t + 1) % len(pts)]]).exterior.is_ccw
                != p.exterior.is_ccw
            ]
            for a, b in combinations(concave, 2):
                if not 0.2 < dist(a, b) < 20:
                    continue
                edge = LineString([a, b])
                if not p.covers(edge):
                    continue
                cuts = sorted(polygons(split(p, edge)), key=lambda q: q.area)
                if (
                    len(cuts) != 2
                    or not 2000 < cuts[0].area < 30000
                    or cuts[0].centroid.y < max(a[1], b[1])
                ):
                    continue
                yield "凹角细颈分离点捺", {i: cuts[0], j: cuts[1]}


def lost_return(parts, bad, names):
    """Recover a missing final downstroke when a later bar owns a second stem."""
    for i in sorted(bad):
        p = parts[i]
        if names[i] != "竖折折" or not solid(p):
            continue
        for j in sorted(bad):
            if names[j : j + 2] != ["横", "竖"]:
                continue
            q, r = parts[j : j + 2]
            if (
                not solid(q)
                or not solid(r)
                or p.boundary.intersection(r.boundary).length < 30
            ):
                continue
            h = band(q, 0)
            v = band(q, 1)
            if not h or not v:
                continue
            lo, hi = h
            _a, b = v
            if not q.covers(box(b, lo, q.bounds[2], hi)):
                continue
            shoulder = min(
                (u for u, v in q.exterior.coords if v == hi and b <= u < b + 30),
                default=b,
            )
            rail = Polygon(
                [(b, lo), (shoulder, hi), (q.bounds[2], hi), (q.bounds[2], lo)]
            )
            yield (
                "折尾归位并分离邻竖",
                {i: p.union(r), j: rail, j + 1: q.difference(rail)},
            )


def restore_sweeps(parts, bad, names):
    from shapely.geometry import LineString
    from shapely.ops import split, unary_union

    for i in sorted(bad):
        p = parts[i]
        if names[i : i + 2] == ["竖折", "撇"] and solid(p) and solid(parts[i + 1]):
            q = parts[i + 1]
            top = p.bounds[1]
            edge = sorted({pt for pt in p.exterior.coords if pt[1] == top})
            if len(edge) >= 2 and 40 < edge[-1][0] - edge[0][0] < 85 and p.touches(q):
                pts = list(q.simplify(0.1).exterior.coords)
                pts = [
                    v
                    for v in pts
                    if top - 36 < v[1] < top - 24
                    and edge[0][0] - 25 < v[0] < edge[-1][0] + 10
                ]
                for a, b in combinations(sorted(pts), 2):
                    if not (abs(a[1] - b[1]) < 0.1 and 40 < b[0] - a[0] < 85):
                        continue
                    cuts = sorted(
                        polygons(split(q, LineString([a, b]))),
                        key=lambda v: v.bounds[1],
                    )
                    cell = Polygon([a, b, edge[-1], edge[0]])
                    if len(cuts) == 2 and cuts[1].covers(cell):
                        yield (
                            "撇贯穿折后横段",
                            {i: cuts[1], i + 1: unary_union([p, cell, cuts[0]])},
                        )
        if (
            names[i] == "横撇"
            and i
            and names[i - 1] == "撇"
            and p.geom_type == "Polygon"
            and len(p.interiors) == 1
        ):
            hole = Polygon(p.interiors[0])
            q = parts[i - 1]
            if solid(q) and hole.area < 20 and hole.distance(q) < 10:
                x, y, X, Y = hole.bounds
                joint = p.intersection(q)
                pts = [
                    pt for pt in p.exterior.coords if joint.distance(Point(pt)) < 0.01
                ]
                if len(pts) >= 2:
                    a, b = min(pts), max(pts)
                    if a[1] < y < Y < b[1] and abs(b[0] - X) < 0.01:
                        cap = Polygon([a, b, (X, y), (x, y)]).convex_hull
                        yield (
                            "沿内孔分离相邻撇头",
                            {
                                i: p.difference(cap),
                                i - 1: q.union(cap.intersection(p)).buffer(0),
                            },
                        )
        if not solid(p):
            continue
        if names[i : i + 2] in (["撇", "捺"], ["横撇", "竖钩"]) and solid(parts[i + 1]):
            q = parts[i + 1]
            seam = p.boundary.intersection(q.boundary)
            if seam.length > 10 and p.touches(q):
                pts = list(p.simplify(2).exterior.coords)[:-1]
                for a in pts:
                    if seam.distance(Point(a)) > 0.01:
                        continue
                    for b in pts:
                        if not 20 < abs(b[0] - a[0]) < 105:
                            continue
                        if names[i] == "撇":
                            if not (
                                b[0] < a[0]
                                and 80 < b[1] - a[1] < seam.length
                                and b[0]
                                == max(
                                    x
                                    for x, y in pts
                                    if x < a[0] - 20 and y < a[1] + seam.length
                                )
                            ):
                                continue
                        elif (
                            abs(b[1] - a[1]) > 12
                            or not b[0] < p.bounds[2]
                            and b[0] > a[0]
                        ):
                            continue
                        edge = LineString([a, b])
                        if not p.covers(edge):
                            continue
                        cuts = sorted(polygons(split(p, edge)), key=lambda u: u.area)
                        if (
                            len(cuts) == 2
                            and cuts[0].area < 0.35 * p.area
                            and cuts[0].boundary.intersection(seam).length > 8
                        ):
                            yield (
                                "顺接起笔斜切面",
                                {i: cuts[1], i + 1: q.union(cuts[0])},
                            )
        if i and names[i - 1 : i + 1] == ["撇", "竖"] and solid(parts[i - 1]):
            upper = parts[i - 1]
            seam = p.boundary.intersection(upper.boundary)
            v = band(p, 1)
            if v and seam.geom_type == "LineString" and not seam.is_empty:
                x, X = v
                bottom, top = sorted(
                    (seam.coords[0], seam.coords[-1]), key=lambda a: a[1]
                )
                if abs(bottom[0] - X) < 0.1 and 0.6 * (X - x) < seam.length < 1.4 * (
                    X - x
                ):
                    for tail in polygons(
                        p.intersection(box(p.bounds[0], p.bounds[1], x, p.bounds[3]))
                    ):
                        ab = sorted(q for q in tail.exterior.coords if q[0] == x)
                        if len(ab) < 2 or ab[-1][1] > top[1] or bottom[1] < ab[0][1]:
                            continue
                        cell = Polygon([ab[0], bottom, top, ab[-1]])
                        if cell.is_valid and p.covers(cell):
                            yield (
                                "穿竖撇尾归位",
                                {
                                    i: p.difference(tail),
                                    i - 1: unary_union([tail, cell, upper]),
                                },
                            )
        if (
            names[i] != "撇"
            or i < 3
            or names[i - 2 : i] != ["横", "横"]
            or not all(map(solid, parts[i - 2 : i]))
        ):
            continue
        h = band(p, 0)
        if not h:
            continue
        lo, hi = h
        if lo <= parts[i - 2].bounds[3]:
            continue
        body = p.intersection(box(p.bounds[0], p.bounds[1], p.bounds[2], lo)).buffer(0)
        if not solid(body) or not body.touches(parts[i - 1]):
            continue
        lower = body.union(parts[i - 1])
        if not solid(lower):
            continue
        bar = p.difference(body)
        base = sorted(v for v in body.exterior.coords if v[1] == lo)
        if len(base) < 2:
            continue
        for j in range(i - 2):
            q = parts[j]
            if names[j] != "平撇" or not solid(q) or q.bounds[1] != hi:
                continue
            edge = sorted(v for v in q.exterior.coords if v[1] == hi)
            if len(edge) < 2:
                continue
            cell = Polygon([edge[0], edge[-1], base[-1], base[0]])
            if not bar.covers(cell):
                continue
            pts = list(q.simplify(3).exterior.coords)[:-1]
            banks = [
                v
                for t, v in enumerate(pts)
                if v[1] > hi + 30
                and any(
                    abs(u[1] - hi) < 0.1 and abs(u[0] - v[0]) < 65
                    for u in (pts[t - 1], pts[(t + 1) % len(pts)])
                )
                and v[1] < hi + 160
            ]
            for a, b in combinations(sorted(banks), 2):
                if not 40 < b[0] - a[0] < 96 or abs(b[1] - a[1]) > 16:
                    continue
                cuts = sorted(
                    polygons(split(q, LineString([a, b]))), key=lambda u: u.centroid.y
                )
                if len(cuts) == 2 and cuts[0].bounds[1] == hi:
                    yield (
                        "跨横续接撇身与撇尾",
                        {
                            i: unary_union([lower, cell, cuts[0]]),
                            i - 1: parts[i - 2],
                            i - 2: bar,
                            j: cuts[1],
                        },
                    )


def abutting_bars(parts, bad, names):
    """Recover a continuous second bar when the first serif touches its start."""
    for i in sorted(bad):
        p = parts[i]
        if names[i] != "横" or not solid(p):
            continue
        h = band(p, 0)
        if not h:
            continue
        lo, hi = h
        _x, y, X, Y = p.bounds
        peak = max(p.exterior.coords, key=lambda t: t[1])
        shoulder = min(
            (u for u, v in p.exterior.coords if v == hi and u > peak[0]), default=X
        )
        if not (lo == y and Y > hi and X - shoulder > 100):
            continue
        for j in range(i + 1, len(parts)):
            q = parts[j]
            if names[j] != "横" or not solid(q) or band(q, 0) != h:
                continue
            u = q.bounds[0]
            bridge = box(X, lo, u, hi)
            if not 40 < u - X < 85 or not any(
                names[t] == "竖" and r.covers(bridge) for t, r in enumerate(parts)
            ):
                continue
            if not p.covers(box(shoulder, lo, X, hi)):
                continue
            # Continue the exposed slope into the contact band.
            dx = (shoulder - peak[0]) * (hi - lo) / (Y - hi)
            for tail in (dx, 0.5 * dx, 0):
                seam = Polygon(
                    [(shoulder, hi), (shoulder + tail, lo), (u, lo), (u, hi)]
                )
                yield "并排横画按衬线分隔", {i: p.difference(seam), j: q.union(seam)}


def parallel_runs(parts, bad, names):
    """Recover split bars that have been assigned to their lower neighbors."""
    from shapely.geometry import LineString
    from shapely.ops import split, unary_union

    for i in sorted(bad):
        p = parts[i]
        if not solid(p):
            continue
        if names[i : i + 2] == ["横", "点"] and solid(parts[i + 1]):
            j = i + 2
            while j < len(names) and names[j] == "横" and solid(parts[j]):
                j += 1
            if j >= len(names) or names[j] != "横" or not parts[j].is_empty:
                continue
            q = band(p, 0)
            if not q:
                continue
            lo = q[0]
            chunks = sorted(
                polygons(
                    split(p, LineString([(p.bounds[0] - 1, lo), (p.bounds[2] + 1, lo)]))
                ),
                key=lambda v: v.bounds[1],
            )
            if (
                len(chunks) == 2
                and chunks[0].bounds[3] == lo
                and chunks[1].bounds[1] == lo
            ):
                bar = chunks[1]
                if (
                    i
                    and names[i - 1] == "撇"
                    and 0 < bar.intersection(parts[i - 1]).area < 30
                ):
                    bar = bar.difference(parts[i - 1])
                yield (
                    "平接点归位并顺排横段",
                    {
                        i: bar,
                        i + 1: chunks[0],
                        **({i - 1: parts[i - 1]} if bar != chunks[1] else {}),
                        **{t: parts[t - 1] for t in range(i + 2, j + 1)},
                    },
                )
        if names[i : i + 3] == ["横", "横", "撇"] and solid(parts[i + 2]):
            h = band(p, 0)
            below = band(parts[i + 1], 0) if solid(parts[i + 1]) else None
            if (
                not h
                or not below
                or below[1] != p.bounds[1]
                or not parts[i + 2].touches(parts[i + 1])
            ):
                continue
            lo, hi = h
            upper = p.intersection(box(p.bounds[0], lo, p.bounds[2], hi))
            q = parts[i + 2]
            ends = [
                sorted({v for v in a.exterior.coords if v[1] == y})
                for a, y in ((p, below[1]), (q, below[0]))
            ]
            if not all(len(e) >= 2 for e in ends):
                continue
            a, b = ends
            cell = Polygon([a[0], a[-1], b[-1], b[0]])
            if cell.is_valid and parts[i + 1].covers(cell):
                yield (
                    "框底分离贯穿撇",
                    {i: upper, i + 2: unary_union([p.difference(upper), cell, q])},
                )
        if names[i : i + 2] == ["撇", "横撇"] and solid(parts[i + 1]):
            q = parts[i + 1]
            h = band(p, 0)
            if not h:
                continue
            for j in range(i):
                a = parts[j]
                if (
                    names[j] != "横"
                    or not solid(a)
                    or band(a, 0) != h
                    or not 40 < p.bounds[0] - a.bounds[2] < 85
                ):
                    continue
                bridge = box(a.bounds[2], h[0], p.bounds[0], h[1])
                if not any(s.covers(bridge) for s in parts):
                    continue
                rail = band(q, 0)
                if not rail:
                    continue
                pts = list(q.simplify(0.1).exterior.coords)
                v = [min((t for t in pts if t[1] == y), default=None) for y in rail]
                if not all(v):
                    continue
                pieces = sorted(
                    polygons(split(q, LineString(v))), key=lambda g: g.centroid.x
                )
                if len(pieces) == 2 and (
                    j >= 2
                    and names[j - 2 : j] == ["横", "竖"]
                    and parts[j - 2].bounds[3] < h[0]
                ):
                    yield (
                        "横段归位并分离折前撇",
                        {
                            j - 1: parts[j - 1],
                            i: pieces[0],
                            i + 1: pieces[1],
                            j: parts[j - 2],
                            j - 2: unary_union([p, a, bridge]),
                        },
                    )


def absorbed(parts, bad, names):
    """An empty slot and a rejected stroke can be two lobes of one outline."""
    from engine.joint_regions import paired_seams
    from engine.partition_search import pairs

    for i in sorted(bad):
        if names[i] in ("点", "平点") and parts[i].is_empty:
            for j, p in enumerate(parts):
                if j in bad or abs(j - i) > 3 or "钩" not in names[j] or not solid(p):
                    continue
                for u, v in pairs(p, p):
                    dot, hook = sorted((u, v), key=lambda s: s.area)
                    if (
                        1200 < dot.area < 0.25 * hook.area
                        and dot.centroid.y > hook.centroid.y
                    ):
                        yield "分离钩旁附着点", {i: dot, j: hook}
        if (
            not i
            or names[i - 1 : i + 1] != ["竖", "横"]
            or not solid(parts[i])
            or parts[i].area > 2500
        ):
            continue
        stem = parts[i - 1].union(parts[i])
        if not solid(stem) or not band(stem, 1) or stem.bounds[1] != parts[i].bounds[1]:
            continue
        for j in sorted(bad):
            if (
                names[j] != "撇"
                or not solid(parts[j])
                or not parts[j].touches(parts[i])
            ):
                continue
            for rule, m in paired_seams(
                [parts[j], parts[j]], {0, 1}, [names[i], names[j]]
            ):
                if m[0].touches(stem):
                    yield rule + "并补齐竖尾", {i - 1: stem, i: m[0], j: m[1]}
    for i, j in combinations(sorted(bad), 2):
        a, b = parts[i], parts[j]
        if names[i] == names[j] or min(a.area, b.area) > max(
            2000, 0.08 * max(a.area, b.area)
        ):
            continue
        merged = a.union(b)
        if not solid(merged):
            continue
        yield from paired_seams(
            [merged if t in (i, j) else g for t, g in enumerate(parts)], {i, j}, names
        )
        if min(a.area, b.area) == 0 and (
            "点" in (names[i], names[j]) or "平点" in (names[i], names[j])
        ):
            for u, v in pairs(merged, merged):
                if min(u.area, v.area) < 1200:
                    continue
                for x, y in ((u, v), (v, u)):
                    if (x.area < y.area) == (names[i] in ("点", "平点")):
                        yield "分离附着点画", {i: x, j: y}


def crossing_groups(parts, bad, names):
    """Rebuild both sides of a crossing from the endpoints on opposite banks."""
    from shapely.ops import unary_union

    for i in sorted(bad):
        p = parts[i]
        if (
            names[i : i + 3] == ["点", "斜钩", "平撇"]
            and p.geom_type == "MultiPolygon"
            and len(p.geoms) == 2
        ):
            stem, cap = parts[i + 1 : i + 3]
            if not solid(stem) or not solid(cap):
                continue
            for dot, tail in (p.geoms, list(p.geoms)[::-1]):
                if not tail.touches(stem) or not cap.touches(stem):
                    continue
                edges = [s.boundary.intersection(stem.boundary) for s in (tail, cap)]
                if any(e.length < 20 for e in edges):
                    continue
                core = unary_union(edges).convex_hull
                if solid(core) and stem.buffer(0.01).covers(core):
                    yield (
                        "斜钩两侧续撇",
                        {i: dot, i + 1: stem, i + 2: unary_union([tail, cap, core])},
                    )
        if not solid(p):
            continue
        if (
            names[i : i + 4] == ["横", "竖", "横撇", "捺"]
            and parts[i + 1].is_empty
            and solid(parts[i + 3])
        ):
            v = band(p, 1)
            hs = sorted(rails(p))
            if not v or len(hs) != 2:
                continue
            x, y, X, Y = p.bounds
            (_, base), (lo, hi) = hs
            if base >= lo:
                continue
            a, b = v
            head = [
                c
                for c in polygons(p.intersection(box(x, hi, X, Y)))
                if c.bounds[0] == a
            ]
            if len(head) != 1:
                continue
            stem = box(a, base, b, hi).union(head[0])
            bar = p.intersection(box(x, lo, X, Y)).buffer(0).difference(head[0])
            if not solid(stem) or not solid(bar):
                continue
            region = unary_union(
                [
                    p.intersection(box(x, y, X, base + (lo - base) * 0.4)),
                    parts[i + 2],
                    parts[i + 3],
                ]
            ).difference(box(a, base, b, lo))
            if region.geom_type != "Polygon":
                continue
            if len(region.interiors) != 1:
                continue
            hole = Polygon(region.interiors[0])
            apex = min(hole.exterior.coords, key=lambda v: v[1])
            A, B, _C, D = hole.bounds
            pts = list(region.simplify(1).exterior.coords)
            roots = sorted(v for v in pts if v[1] == D and v[0] <= A)
            if len(roots) < 2:
                continue
            # At the crossing the inner apex and the three external
            # concavities bound a common quadrilateral. Separate the four
            # arms, then reunite opposite arms with the complete cell.
            from math import dist

            from shapely.geometry import LineString
            from shapely.ops import split

            pts = list(region.exterior.coords)[:-1]
            near = [
                u
                for n, u in enumerate(pts)
                if Polygon([pts[n - 1], u, pts[(n + 1) % len(pts)]]).area
                > 0.2 * dist(pts[n - 1], u) * dist(u, pts[(n + 1) % len(pts)])
                and u[1] < B
                and abs(u[0] - apex[0]) < 110
                and B - u[1] < 160
                and Polygon([pts[n - 1], u, pts[(n + 1) % len(pts)]]).exterior.is_ccw
                != region.exterior.is_ccw
            ]
            if len(near) != 3:
                continue
            cell = Polygon([apex, *near]).convex_hull
            if (
                not solid(cell)
                or len(cell.exterior.coords) != 5
                or not region.covers(cell)
            ):
                continue
            arms = sorted(polygons(region.difference(cell)), key=lambda a: a.centroid.y)
            if len(arms) != 3:
                continue
            tail, foot = sorted(arms[:2], key=lambda a: a.centroid.x)
            # Disconnect the start of the rightward sweep at the bar.
            fork = sorted(
                polygons(split(arms[2], LineString([max(roots), (A, D)]))),
                key=lambda a: a.centroid.x,
            )
            if len(fork) == 2:
                yield (
                    "横撇捺复原",
                    {
                        i: bar,
                        i + 1: stem,
                        i + 2: unary_union([fork[1], cell, tail]),
                        i + 3: unary_union([fork[0], cell, foot]),
                    },
                )


def split_neighbors(parts, bad, names):
    from engine.partition_search import pairs

    for i in sorted(bad):
        p = parts[i]
        if not solid(p):
            continue
        if names[i : i + 2] == ["撇", "撇"] and parts[i + 1].is_empty:
            for a, b in pairs(p, p):
                left, right = sorted((a, b), key=lambda g: g.centroid.x)
                if (
                    left.bounds[3] > right.bounds[3]
                    and left.bounds[1] < right.bounds[1]
                    and left.bounds[2] < right.bounds[2]
                ):
                    yield "并排撇按外框先行", {i: left, i + 1: right}
        if names[i] != "撇" or not band(p, 0):
            continue
        for j in sorted(bad):
            if (
                names[j] != "横折"
                or j < i + 4
                or names[j - 1] != "竖"
                or not solid(parts[j])
            ):
                continue
            t = j - 2
            if (
                names[t] != "横"
                or not solid(parts[t])
                or not parts[t].touches(parts[j])
            ):
                continue
            for a, b in pairs(p, p):
                for bar, pie in ((a, b), (b, a)):
                    if not band(bar, 0) or band(pie, 0):
                        continue
                    t = j - 2
                    m = {i: pie, j: parts[t].union(parts[j])}
                    while (
                        t > i
                        and names[t] == "横"
                        and parts[t].centroid.y < bar.centroid.y
                    ):
                        m[t] = bar
                        if (
                            names[t - 1] != "横"
                            or not solid(parts[t - 1])
                            or parts[t - 1].centroid.y > bar.centroid.y
                        ):
                            break
                        m[t] = parts[t - 1]
                        t -= 1
                    if t in m:
                        yield "分离粘连横段并接回框顶", m


def dot_contacts(parts, bad, names):
    """Separate a dot from an adjacent rail or the cap of a lower stem."""
    from shapely.geometry import LineString
    from shapely.ops import split

    for i in sorted(bad):
        if names[i] != "点":
            continue
        p = parts[i]
        if (
            p.geom_type == "MultiPolygon"
            and len(p.geoms) == 2
            and names[i + 1 : i + 3] == ["横", "竖"]
        ):
            dot, arm = sorted(p.geoms, key=lambda g: g.centroid.y, reverse=True)
            left, foot = parts[i + 1 : i + 3]
            h = band(arm, 0)
            v = band(foot, 1) if solid(foot) else None
            if (
                not h
                or not v
                or not solid(left)
                or not (left.touches(arm) and left.touches(foot))
            ):
                continue
            a, b = v
            lo, hi = h
            if not (
                arm.bounds[0] == b
                and foot.bounds[3] == lo
                and dot.bounds[1] > hi
                and left.bounds[3] > hi
            ):
                continue
            top = left.intersection(box(a, lo, left.bounds[2], left.bounds[3]))
            yield (
                "点画分离横臂并恢复贯穿竖",
                {
                    i: dot,
                    i + 1: left.intersection(box(left.bounds[0], lo, b, hi)).union(arm),
                    i + 2: top.union(foot),
                },
            )
        if not solid(p):
            continue
        for j, q in enumerate(parts):
            if names[j] != "竖" or not solid(q) or not p.touches(q):
                continue
            a, b = q.bounds[0], q.bounds[2]
            y = q.bounds[3]
            if (
                not p.bounds[0] < a < b
                or p.bounds[2] <= b
                or q.bounds[1] >= p.bounds[1]
            ):
                continue
            pts = list(p.simplify(0.5).exterior.coords)[:-1]
            for n, (x1, y1) in enumerate(pts):
                if (
                    Polygon(
                        [pts[n - 1], pts[n], pts[(n + 1) % len(pts)]]
                    ).exterior.is_ccw
                    == p.exterior.is_ccw
                ):
                    continue
                if not a < x1 < b or abs(y1 - y) > 0.22 * (b - a):
                    continue
                pair = sorted(
                    polygons(split(p, LineString([(a, y), (x1, y1)]))),
                    key=lambda g: g.area,
                )
                if len(pair) == 2 and pair[0].bounds[2] > b and pair[0].touches(q):
                    yield "点竖贴合归还下方弧衬线", {i: pair[1], j: q.union(pair[0])}


def displaced_sweep(parts, bad, names):
    """A detached vertical in a falling slot, with the sweep above its row."""
    for i in sorted(bad):
        p = parts[i]
        if (
            names[i] != "撇"
            or not solid(p)
            or not band(p, 1)
            or any(p.intersects(q) for j, q in enumerate(parts) if j != i)
        ):
            continue
        for j in range(i + 1, len(parts)):
            q = parts[j]
            if (
                names[j] != "竖"
                or not solid(q)
                or q.bounds[1] <= p.bounds[3]
                or band(q, 1)
            ):
                continue
            if not any(
                names[t] == "横"
                and q.touches(parts[t])
                and parts[t].bounds[1] > p.bounds[3]
                for t in range(i + 1, j)
            ):
                continue
            change = {i: q, j: p}
            yield "上下排撇竖归位", change


def frame_fragments(parts, bad, names):
    """Recover a right wall attached to an inner bar and a detached roof."""
    from shapely.ops import unary_union

    for i in sorted(bad):
        if parts[i].geom_type != "MultiPolygon" or len(parts[i].geoms) != 2:
            continue
        for wall, spare in [tuple(parts[i].geoms), tuple(reversed(parts[i].geoms))]:
            h = band(wall, 0)
            v = band(wall, 1)
            if not h or not v or wall.bounds[0] >= v[0] - 60:
                continue
            left = wall.bounds[0]
            bar = box(left, h[0], v[0], h[1])
            if not wall.covers(bar):
                continue
            stem = wall.difference(bar)
            if not solid(stem):
                continue
            if (
                i > 0
                and names[i - 1 : i + 1] == ["横折", "横"]
                and parts[i - 1].touches(stem)
            ):
                for j, t in enumerate(parts):
                    if (
                        names[j] != "横"
                        or not solid(t)
                        or j == i
                        or not t.touches(parts[i - 1])
                        or not band(t, 0)
                    ):
                        continue
                    if abs(t.bounds[0] - left) < 1 and t.bounds[1] == stem.bounds[3]:
                        yield (
                            "框顶衔接右壁并还原内横",
                            {
                                i - 1: unary_union([t, parts[i - 1], stem]),
                                i: bar,
                                j: spare,
                            },
                        )


def crossed_frames(parts, bad, names):
    from shapely.ops import unary_union

    for i in sorted(bad):
        p = parts[i]
        if (
            names[i] == "横折"
            and p.geom_type == "Polygon"
            and p.interiors
            and names[i + 1 : i + 3] == ["横", "横"]
        ):
            h = band(p, 0)
            v = band(p, 1)
            if not h or not v:
                continue
            a, b = v
            lo, hi = h
            x, y, X, Y = p.bounds
            for j in sorted(bad):
                if (
                    j <= i + 2
                    or names[j] != "横折钩"
                    or not parts[j].touches(parts[i + 2])
                ):
                    continue
                tops = [t for t in rails(p) if t[0] > hi]
                if len(tops) != 1:
                    continue
                roof = tops[0][0]
                fold = unary_union(
                    [
                        p.intersection(box(x, roof, X, Y)),
                        p.intersection(box(a, y, b, roof)),
                        *(
                            g
                            for g in polygons(p.intersection(box(b, hi, X, roof)))
                            if g.bounds[3] == roof
                        ),
                    ]
                )
                bar = p.intersection(box(x, lo, X, hi)).union(
                    p.intersection(box(b, hi, X, roof))
                )
                # Strip the section of the right wall above the crossbar.
                bar = max(
                    polygons(bar.difference(box(a, hi, b, roof))), key=lambda g: g.area
                )
                m = {
                    i: fold,
                    i + 1: bar,
                    i + 2: parts[i + 1],
                    j: parts[j].union(parts[i + 2]),
                }
                for t, q in enumerate(parts):
                    if (
                        names[t] == "竖"
                        and solid(q)
                        and q.bounds[3] > Y
                        and q.bounds[1] < y
                        and q.intersects(fold)
                    ):
                        m[t] = q
                if (
                    names[j + 1 : j + 3] == ["横", "横"]
                    and all(map(solid, parts[j + 1 : j + 3]))
                    and parts[j + 1].centroid.y < parts[j + 2].centroid.y
                ):
                    m.update({j + 1: parts[j + 2], j + 2: parts[j + 1]})
                yield "贯穿横折和下框按层拆分", m
        if names[i] != "捺" or i == 0 or names[i - 1] != "撇" or not solid(p):
            continue
        lower = parts[i - 1]
        if not solid(lower) or not band(lower, 1):
            continue
        pts = list(p.simplify(3).exterior.coords)[:-1]
        inner = [
            u
            for n, u in enumerate(pts)
            if Polygon([pts[n - 1], u, pts[(n + 1) % len(pts)]]).exterior.is_ccw
            != p.exterior.is_ccw
        ]
        if len(inner) > 10:
            continue
        for corners in combinations(inner, 4):
            cell = Polygon(corners).convex_hull
            if not solid(cell) or not 1200 < cell.area < 6500 or not p.covers(cell):
                continue
            arms = list(polygons(p.difference(cell)))
            if len(arms) != 4:
                continue
            left, right = [], []
            for arm in arms:
                dx, dy = (
                    arm.centroid.x - cell.centroid.x,
                    arm.centroid.y - cell.centroid.y,
                )
                (left if dx * dy > 0 else right).append(arm)
            if len(left) != 2 or len(right) != 2:
                continue
            for j in sorted(bad):
                if (
                    j <= i
                    or names[j] != "撇"
                    or not solid(parts[j])
                    or band(parts[j], 1) != band(lower, 1)
                ):
                    continue
                a, b = band(lower, 1)
                gap = box(a, lower.bounds[3], b, parts[j].bounds[1])
                cross = next(
                    (
                        t
                        for t, q in enumerate(parts)
                        if q.covers(gap) and names[t] == "横"
                    ),
                    None,
                )
                if cross is None:
                    continue
                yield (
                    "撇捺四臂归位并接回长撇",
                    {
                        cross: parts[cross],
                        i - 1: unary_union([*left, cell]),
                        i: unary_union([*right, cell]),
                        j: unary_union([lower, gap, parts[j]]),
                    },
                )


def displaced_slots(parts, bad, names):
    from engine.partition_search import pairs

    for i in sorted(bad):
        p = parts[i]
        if names[i] != "竖" or not solid(p):
            continue
        if i and names[i - 1] == "横" and solid(parts[i - 1]):
            for j in sorted(bad):
                if (
                    j <= i
                    or names[j] != "竖"
                    or p.intersection(parts[j]).area < 0.7 * p.area
                ):
                    continue
                region = parts[i - 1]
                v = band(region, 1)
                if v:
                    x, y, X, Y = region.bounds
                    a, b = v
                    left = region.intersection(box(x, y, a, Y)).buffer(0)
                    right = region.intersection(box(a, y, X, Y)).buffer(0)
                    if (
                        solid(left)
                        and solid(right)
                        and left.intersection(right).length < 10
                    ):
                        if (
                            j > 0
                            and names[j - 1] == "横撇弯钩"
                            and solid(parts[j - 1])
                            and right.touches(parts[j - 1])
                        ):
                            for roof, stem in pairs(right, right):
                                if roof.centroid.y < stem.centroid.y:
                                    roof, stem = stem, roof
                                if roof.bounds[0] >= b and band(stem, 1):
                                    yield (
                                        "横尾窄接触拆分耳旁竖臂",
                                        {
                                            i - 1: left,
                                            j: stem,
                                            i: p.union(parts[j]),
                                            j - 1: roof.union(parts[j - 1]),
                                        },
                                    )
                        yield (
                            "横尾窄接触归还竖边",
                            {i - 1: left, j: right, i: p.union(parts[j])},
                        )
                for a, b in pairs(parts[i - 1], parts[i - 1]):
                    bar, stem = sorted((a, b), key=lambda g: g.centroid.x)
                    if (
                        band(bar, 0)
                        and band(stem, 1)
                        and stem.centroid.x > p.centroid.x
                    ):
                        yield (
                            "分离横尾接触竖并消除重影",
                            {i - 1: bar, j: stem, i: p.union(parts[j])},
                        )
        if names[i : i + 2] == ["竖", "横"] and i + 1 in bad and solid(parts[i + 1]):
            for lo, hi in rails(p):
                if (
                    abs(lo - p.bounds[1]) > 0.01
                    or p.intersection(parts[i + 1]).area > 0
                ):
                    continue
                stem = p.intersection(
                    box(p.bounds[0], hi, p.bounds[2], p.bounds[3])
                ).buffer(0)
                bar = p.intersection(box(p.bounds[0], lo, p.bounds[2], hi))
                if not solid(stem) or not band(stem, 1):
                    continue
                for j, q in enumerate(parts):
                    if (
                        names[j] == "横"
                        and j > i + 1
                        and q.intersection(parts[i + 1]).area > 0.85 * parts[i + 1].area
                        and parts[i + 1].difference(q).area < 0.001
                    ):
                        yield "重复横归还上框底边", {i: stem, i + 1: bar, j: q}


def frame_roof(parts, bad, names):
    for i in sorted(bad):
        p = parts[i]
        if names[i] == "横折" and solid(p) and names[i - 1] == "竖":
            v = band(p, 1)
            h = band(p, 0)
            if not v or not h or p.bounds[3] < h[1] + 35:
                continue
            for j in range(max(0, i - 4), i - 1):
                q = parts[j]
                if (
                    names[j] != "横"
                    or not solid(q)
                    or not q.touches(p)
                    or not band(q, 0)
                ):
                    continue
                bar = box(p.bounds[0], h[0], v[0], h[1])
                if not p.covers(bar):
                    continue
                m = {i: p.difference(bar).union(q)}
                slots = [j]
                for t, u in enumerate(parts):
                    if names[t] != "横" or not solid(u) or t == j:
                        continue
                    left, _, right, _ = u.bounds
                    if min(right, v[0]) - max(left, p.bounds[0]) > 0.85 * (
                        v[0] - p.bounds[0]
                    ):
                        slots.append(t)
                rows = sorted(
                    [bar] + [parts[t] for t in slots[1:]], key=lambda u: -u.centroid.y
                )
                if not all(a.bounds[1] >= b.bounds[3] for a, b in pairwise(rows)):
                    continue
                m.update(zip(sorted(slots), rows))
                yield "框内横归位并接回上沿", m


def orphan_axes(parts, bad, names):
    """Frame strokes may have acquired detached pieces of a crossing elsewhere."""
    from shapely.ops import unary_union

    walls = [
        i
        for i in sorted(bad)
        if names[i] == "横折" and parts[i].geom_type == "MultiPolygon"
    ]
    if len(walls) < 2:
        return
    change = {}
    loose = []
    for i in walls:
        ps = list(parts[i].geoms)
        keep = [q for q in ps if band(q, 0) and band(q, 1)]
        if len(keep) != 1:
            return
        change[i] = keep[0]
        loose.extend(q for q in ps if q != keep[0])
    for i in sorted(bad):
        if names[i] != "竖":
            continue
        for j in sorted(bad):
            if names[j] != "横":
                continue
            g = unary_union([*loose, parts[i], parts[j]])
            if not solid(g):
                continue
            v, h = band(g, 1), band(g, 0)
            if not v or not h:
                continue
            _x, y, _X, Y = g.bounds
            a, b = v
            lo, hi = h
            stem = box(a, y, b, Y)
            if not g.covers(stem) or not y + 80 < lo < hi < Y - 80:
                continue
            bar = g.difference(stem).union(box(a, lo, b, hi))
            if solid(bar) and band(bar, 0) == h and bar.bounds[1] == lo:
                yield "分离框外碎片还原横竖贯穿", {**change, i: stem, j: bar}


def divided_stems(parts, bad, names):
    from shapely.geometry import LineString
    from shapely.ops import split, unary_union

    for i in sorted(bad):
        p = parts[i]
        if names[i] != "竖弯钩":
            continue
        if not solid(p):
            continue
        v = band(p, 1)
        if not v:
            continue
        a, b = v
        if (
            i >= 4
            and names[i - 3 : i] == ["平撇", "横", "横"]
            and parts[i - 1].geom_type == "MultiPolygon"
            and len(parts[i - 1].geoms) == 2
        ):
            lower, bar = sorted(parts[i - 1].geoms, key=lambda g: g.centroid.y)
            if not lower.touches(p) or not parts[i - 2].touches(parts[i - 4]):
                continue
            peaks = [
                q
                for q in range(i - 4)
                if names[q] == "横折" and parts[q].touches(parts[i - 3])
            ]
            if len(peaks) != 1:
                continue
            pts = list(p.simplify(0.1).exterior.coords)
            left = sorted(u for u in pts if u[0] == a)
            right = sorted(u for u in pts if u[0] == b)
            if not left or len(right) < 3:
                continue
            pieces = sorted(
                polygons(split(p, LineString([left[-1], right[-1]]))),
                key=lambda t: -t.centroid.y,
            )
            if len(pieces) != 2:
                continue
            top, bot = pieces
            ends = sorted(u for u in right if abs(u[1] - lower.centroid.y) < 45)
            joins = sorted(u for u in lower.exterior.coords if u[0] == a)
            if len(ends) != 2 or len(joins) != 2:
                continue
            wings = list(polygons(split(bot, LineString(ends))))
            if len(wings) != 2:
                continue
            wing = max(wings, key=lambda t: t.centroid.y)
            cell = Polygon([*ends, *reversed(joins)])
            q = peaks[0]
            yield (
                "斜横贯穿竖弯钩并归还折峰",
                {
                    q: parts[q].union(parts[i - 3]),
                    i - 4: parts[i - 4].union(parts[i - 2]),
                    i - 3: top,
                    i - 2: bar,
                    i - 1: unary_union([lower, cell, wing]),
                    i: bot.difference(wing),
                },
            )


def hidden_joins(parts, bad, names):
    for i in sorted(bad):
        p = parts[i]
        if not solid(p):
            continue
        if i and names[i - 1 : i + 2] == ["撇", "竖", "横折"] and solid(parts[i - 1]):
            # A tiny horizontal ledge between a sloping shoulder and the
            # vertical shaft is inside the diagonal. Replace by a single chord.
            pts = list(p.simplify(0.05).exterior.coords)[:-1]
            for u in range(len(pts)):
                a, b, c, d = [pts[t % len(pts)] for t in range(u, u + 4)]
                if a[1] < d[1]:
                    a, b, c, d = d, c, b, a
                if not (
                    a[0] == p.bounds[2]
                    and b[1] == c[1]
                    and 0 < b[0] - c[0] < 7
                    and 15 < a[1] - b[1] < 55
                    and c[1] - d[1] > 70
                ):
                    continue
                patch = Polygon([a, b, c])
                if p.covers(patch) and parts[i - 1].covers(patch):
                    yield "斜穿竖肩消除内侧台阶", {i: p.difference(patch)}


def paired_stems(parts, bad, names):
    from shapely.ops import unary_union

    for i in sorted(bad):
        if i < 2 or names[i - 2 : i + 1] != ["横", "竖", "竖"]:
            continue
        prior, left, right = parts[i - 2 : i + 1]
        if not solid(left) or not solid(right):
            continue
        g = unary_union([prior, left, right])
        if not solid(g):
            continue
        h = band(g, 0)
        a, b = band(left, 1), band(right, 1)
        if not h or not a or not b or a[1] >= b[0]:
            continue
        lo, hi = h
        x, y, X, Y = g.bounds
        if not (x < a[0] - 60 and X > b[1] + 70 and y < lo - 30 and Y > hi + 40):
            continue
        lower = sorted(
            polygons(g.intersection(box(x, y, X, lo))), key=lambda q: q.centroid.x
        )
        upper = sorted(
            polygons(g.intersection(box(x, hi, X, Y))), key=lambda q: q.centroid.x
        )
        if len(lower) != 2 or len(upper) != 3 or upper[-1].bounds[0] < b[1]:
            continue
        bar = g.intersection(box(x, lo, X, hi)).union(upper[-1]).buffer(0)
        stems = [
            unary_union([u, d, box(v[0], lo, v[1], hi)])
            for u, d, v in zip(upper, lower, [a, b])
        ]
        yield "双竖按上下断面还原贯穿横", {i - 2: bar, i - 1: stems[0], i: stems[1]}


def displaced_hook(parts, bad, names):
    """Recover a lost hook before choosing between competing local cuts."""
    from engine.partition_search import cap_across_rail

    for i in sorted(bad):
        p = parts[i]
        if names[i] != "撇" or p.geom_type != "MultiPolygon" or len(p.geoms) != 2:
            continue
        sweep, body = sorted(p.geoms, key=lambda t: t.centroid.x)
        for j in sorted(bad):
            if names[j] != "竖" or not parts[j].is_empty:
                continue
            trial = parts.copy()
            trial[i], trial[j] = sweep, body
            for _, changes in hidden_joins(trial, bad, names):
                if j not in changes:
                    continue
                for _, bridge in cap_across_rail(trial, bad, names):
                    if i in bridge and changes.keys().isdisjoint(bridge):
                        yield "分离弯钩并补齐撇头贯穿", {**changes, **bridge}


def sweep_above_frame(parts, bad, names):
    """A sweep crosses the preceding rail before touching the lower return."""
    from shapely.geometry import LineString
    from shapely.ops import split, unary_union

    for i in sorted(bad):
        if i == 0 or names[i] != "撇" or names[i - 1] != "横":
            continue
        p = parts[i]
        if not solid(p) or not solid(parts[i - 1]):
            continue
        levels = band(parts[i - 1], 0)
        if not levels:
            continue
        lo, hi = levels
        for j in sorted(bad):
            if j <= i or names[j : j + 2] != ["横折钩", "竖弯钩"]:
                continue
            hook, turn = parts[j : j + 2]
            if not solid(hook) or not solid(turn):
                continue
            h = band(hook, 0)
            v = band(turn, 1)
            if (
                not h
                or not v
                or not turn.touches(p)
                or hook.intersection(turn).area < 1
            ):
                continue
            a, b = v
            pts = list(turn.exterior.coords)[:-1]
            seat = [
                u
                for u in pts
                if a < u[0] < b
                and h[1] < u[1] < lo - 1
                and p.boundary.distance(Point(u)) < 0.01
            ]
            roots = [u for u in pts if u[0] == a and h[0] < u[1] < h[1]]
            if len(seat) != 1 or len(roots) != 1:
                continue
            top = min(
                (u for u in p.exterior.coords if abs(u[1] - hi) < 0.01), default=None
            )
            base = min(
                (u for u in hook.exterior.coords if abs(u[1] - lo) < 0.01), default=None
            )
            if not top or not base or not 0 < top[0] - base[0] < hi - lo:
                continue
            region = unary_union([p, hook, turn])
            if not solid(region):
                continue
            sides = sorted(
                polygons(split(region, LineString([roots[0], seat[0]]))),
                key=lambda q: q.centroid.x,
            )
            if len(sides) != 2:
                continue
            left, right = sides
            turns = sorted(
                polygons(split(turn, LineString([roots[0], seat[0]]))),
                key=lambda q: q.area,
            )
            if len(turns) != 2:
                continue
            floor = turns[-1]
            roof = right.difference(floor)
            # Fill the triangular void entirely inside the overlying crossbar.
            seam = left.intersection(parts[i - 1])
            fill = seam.convex_hull
            if fill.area < 1 or not parts[i - 1].covers(fill):
                continue
            sweep = left.union(fill)
            if sweep.boundary.distance(Point(base)) > 0.01:
                continue
            yield (
                "穿横撇沿下框左肩分离",
                {i - 1: parts[i - 1], i: sweep, j: roof, j + 1: floor},
            )
