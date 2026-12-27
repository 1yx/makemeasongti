"""Separate neighbouring bars and recover sweeps attached to them."""

from itertools import combinations

from shapely.geometry import Point, Polygon, box

from songti.cut.features.width_transition import band
from songti.cut.joins.joint_seam import solid
from songti.cut.regions.joint_regions import polygons, rails


def reset_rail(parts, bad, names):
    """Remove a notch only inside a verified through crossing."""
    from songti.cut.joins.seam_review import through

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
                q.covers(patch) and through(q, p) for j, q in enumerate(parts) if names[j] == "竖"
            ):
                yield "交叉内横缘拉齐", {i: replacement}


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
                    if top - 36 < v[1] < top - 24 and edge[0][0] - 25 < v[0] < edge[-1][0] + 10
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
                pts = [pt for pt in p.exterior.coords if joint.distance(Point(pt)) < 0.01]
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
                                    x for x, y in pts if x < a[0] - 20 and y < a[1] + seam.length
                                )
                            ):
                                continue
                        elif abs(b[1] - a[1]) > 12 or not b[0] < p.bounds[2] and b[0] > a[0]:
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
                bottom, top = sorted((seam.coords[0], seam.coords[-1]), key=lambda a: a[1])
                if abs(bottom[0] - X) < 0.1 and 0.6 * (X - x) < seam.length < 1.4 * (X - x):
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
                cuts = sorted(polygons(split(q, LineString([a, b]))), key=lambda u: u.centroid.y)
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
        shoulder = min((u for u, v in p.exterior.coords if v == hi and u > peak[0]), default=X)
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
                seam = Polygon([(shoulder, hi), (shoulder + tail, lo), (u, lo), (u, hi)])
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
                polygons(split(p, LineString([(p.bounds[0] - 1, lo), (p.bounds[2] + 1, lo)]))),
                key=lambda v: v.bounds[1],
            )
            if len(chunks) == 2 and chunks[0].bounds[3] == lo and chunks[1].bounds[1] == lo:
                bar = chunks[1]
                if i and names[i - 1] == "撇" and 0 < bar.intersection(parts[i - 1]).area < 30:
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
                pieces = sorted(polygons(split(q, LineString(v))), key=lambda g: g.centroid.x)
                if len(pieces) == 2 and (
                    j >= 2 and names[j - 2 : j] == ["横", "竖"] and parts[j - 2].bounds[3] < h[0]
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
            head = [c for c in polygons(p.intersection(box(x, hi, X, Y))) if c.bounds[0] == a]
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
            if not solid(cell) or len(cell.exterior.coords) != 5 or not region.covers(cell):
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
    from songti.cut.regions.partition_search import pairs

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
            if names[j] != "横折" or j < i + 4 or names[j - 1] != "竖" or not solid(parts[j]):
                continue
            t = j - 2
            if names[t] != "横" or not solid(parts[t]) or not parts[t].touches(parts[j]):
                continue
            for a, b in pairs(p, p):
                for bar, pie in ((a, b), (b, a)):
                    if not band(bar, 0) or band(pie, 0):
                        continue
                    t = j - 2
                    m = {i: pie, j: parts[t].union(parts[j])}
                    while t > i and names[t] == "横" and parts[t].centroid.y < bar.centroid.y:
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
            if not h or not v or not solid(left) or not (left.touches(arm) and left.touches(foot)):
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
            if not p.bounds[0] < a < b or p.bounds[2] <= b or q.bounds[1] >= p.bounds[1]:
                continue
            pts = list(p.simplify(0.5).exterior.coords)[:-1]
            for n, (x1, y1) in enumerate(pts):
                if (
                    Polygon([pts[n - 1], pts[n], pts[(n + 1) % len(pts)]]).exterior.is_ccw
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
            if names[j] != "竖" or not solid(q) or q.bounds[1] <= p.bounds[3] or band(q, 1):
                continue
            if not any(
                names[t] == "横" and q.touches(parts[t]) and parts[t].bounds[1] > p.bounds[3]
                for t in range(i + 1, j)
            ):
                continue
            change = {i: q, j: p}
            yield "上下排撇竖归位", change
