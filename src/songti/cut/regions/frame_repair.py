"""Recover frame fragments, missing returns and displaced corners."""

from itertools import combinations, pairwise

from shapely.geometry import Point, Polygon, box

from songti.cut.features.width_transition import band
from songti.cut.joins.joint_seam import solid
from songti.cut.regions.joint_regions import polygons, rails


def rejoin(parts, bad, names):
    from shapely.ops import unary_union

    from songti.cut.regions.partition_search import continuous_sweep

    for i in sorted(bad):
        p = parts[i]
        if not solid(p):
            continue
        x, y, X, Y = p.bounds
        if names[i] == "竖":
            levels = rails(p)
            if i and names[i - 1] == "横折":
                seam = p.boundary.intersection(parts[i - 1].boundary)
                if (
                    seam is not None
                    and seam.length
                    and seam.bounds[3] == Y
                    and 20 < Y - seam.bounds[1] < 40
                ):
                    levels.append((seam.bounds[1], Y))
            for lo, hi in levels:
                if y == lo and hi < Y and p.covers(box(x, lo, X, hi)):
                    # A T-shaped candidate holds the bar of the upper frame.
                    # Two later half-bars belong to one lower crossing.
                    for j, k in zip(range(i + 1, len(parts) - 1), range(i + 2, len(parts))):
                        if names[j : k + 1] != ["横", "横"]:
                            continue
                        left_part, r = parts[j], parts[k]
                        if not solid(left_part) or not solid(r):
                            continue
                        h = band(left_part, 0)
                        if not h or h != band(r, 0) or h[1] >= y:
                            continue
                        a, b = left_part.bounds[2], r.bounds[0]
                        if not 30 < b - a < 95:
                            continue
                        bridge = box(a, h[0], b, h[1])
                        spanning = {t: q for t, q in enumerate(parts) if q.covers(bridge)}
                        if not spanning:
                            continue
                        rr = r.union(box(a - 25, h[0], b + 25, h[1])).union(left_part)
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
        bar = box(min(x for x, y in sweep.exterior.coords if y == h[1]), h[0], v[0], h[1])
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
            if not solid(q) or not solid(r) or p.boundary.intersection(r.boundary).length < 30:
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
            rail = Polygon([(b, lo), (shoulder, hi), (q.bounds[2], hi), (q.bounds[2], lo)])
            yield (
                "折尾归位并分离邻竖",
                {i: p.union(r), j: rail, j + 1: q.difference(rail)},
            )


def absorbed(parts, bad, names):
    """An empty slot and a rejected stroke can be two lobes of one outline."""
    from songti.cut.regions.joint_regions import paired_seams
    from songti.cut.regions.partition_search import pairs

    for i in sorted(bad):
        if names[i] in ("点", "平点") and parts[i].is_empty:
            for j, p in enumerate(parts):
                if j in bad or abs(j - i) > 3 or "钩" not in names[j] or not solid(p):
                    continue
                for u, v in pairs(p, p):
                    dot, hook = sorted((u, v), key=lambda s: s.area)
                    if 1200 < dot.area < 0.25 * hook.area and dot.centroid.y > hook.centroid.y:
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
            if names[j] != "撇" or not solid(parts[j]) or not parts[j].touches(parts[i]):
                continue
            for rule, m in paired_seams([parts[j], parts[j]], {0, 1}, [names[i], names[j]]):
                if m[0].touches(stem):
                    yield rule + "并补齐竖尾", {i - 1: stem, i: m[0], j: m[1]}
    for i, j in combinations(sorted(bad), 2):
        a, b = parts[i], parts[j]
        if names[i] == names[j] or min(a.area, b.area) > max(2000, 0.08 * max(a.area, b.area)):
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
            if i > 0 and names[i - 1 : i + 1] == ["横折", "横"] and parts[i - 1].touches(stem):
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
                if j <= i + 2 or names[j] != "横折钩" or not parts[j].touches(parts[i + 2]):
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
                bar = p.intersection(box(x, lo, X, hi)).union(p.intersection(box(b, hi, X, roof)))
                # Strip the section of the right wall above the crossbar.
                bar = max(polygons(bar.difference(box(a, hi, b, roof))), key=lambda g: g.area)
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
                    (t for t, q in enumerate(parts) if q.covers(gap) and names[t] == "横"),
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
    from songti.cut.regions.partition_search import pairs

    for i in sorted(bad):
        p = parts[i]
        if names[i] != "竖" or not solid(p):
            continue
        if i and names[i - 1] == "横" and solid(parts[i - 1]):
            for j in sorted(bad):
                if j <= i or names[j] != "竖" or p.intersection(parts[j]).area < 0.7 * p.area:
                    continue
                region = parts[i - 1]
                v = band(region, 1)
                if v:
                    x, y, X, Y = region.bounds
                    a, b = v
                    left = region.intersection(box(x, y, a, Y)).buffer(0)
                    right = region.intersection(box(a, y, X, Y)).buffer(0)
                    if solid(left) and solid(right) and left.intersection(right).length < 10:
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
                    if band(bar, 0) and band(stem, 1) and stem.centroid.x > p.centroid.x:
                        yield (
                            "分离横尾接触竖并消除重影",
                            {i - 1: bar, j: stem, i: p.union(parts[j])},
                        )
        if names[i : i + 2] == ["竖", "横"] and i + 1 in bad and solid(parts[i + 1]):
            for lo, hi in rails(p):
                if abs(lo - p.bounds[1]) > 0.01 or p.intersection(parts[i + 1]).area > 0:
                    continue
                stem = p.intersection(box(p.bounds[0], hi, p.bounds[2], p.bounds[3])).buffer(0)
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
                if names[j] != "横" or not solid(q) or not q.touches(p) or not band(q, 0):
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
                    if min(right, v[0]) - max(left, p.bounds[0]) > 0.85 * (v[0] - p.bounds[0]):
                        slots.append(t)
                rows = sorted([bar] + [parts[t] for t in slots[1:]], key=lambda u: -u.centroid.y)
                if not all(a.bounds[1] >= b.bounds[3] for a, b in pairwise(rows)):
                    continue
                m.update(zip(sorted(slots), rows))
                yield "框内横归位并接回上沿", m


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
            if not h or not v or not turn.touches(p) or hook.intersection(turn).area < 1:
                continue
            a, b = v
            pts = list(turn.exterior.coords)[:-1]
            seat = [
                u
                for u in pts
                if a < u[0] < b and h[1] < u[1] < lo - 1 and p.boundary.distance(Point(u)) < 0.01
            ]
            roots = [u for u in pts if u[0] == a and h[0] < u[1] < h[1]]
            if len(seat) != 1 or len(roots) != 1:
                continue
            top = min((u for u in p.exterior.coords if abs(u[1] - hi) < 0.01), default=None)
            base = min((u for u in hook.exterior.coords if abs(u[1] - lo) < 0.01), default=None)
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
