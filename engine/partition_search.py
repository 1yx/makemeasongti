"""Generate local partitions from the outside silhouette of two strokes."""

from itertools import combinations, pairwise
from math import dist

from shapely.geometry import LineString, Point, Polygon
from shapely.ops import split, unary_union

from engine.contact_recut import corners_at_contact
from engine.joint_regions import polygons, rails
from engine.joint_seam import solid
from engine.overlap import validate_cell
from engine.seam_review import through


def pairs(a, b):
    merged = a.union(b)
    chunks = list(polygons(merged))
    if len(chunks) == 2 and all(map(solid, chunks)):
        yield tuple(chunks)
        return
    if len(chunks) != 1:
        return
    region = chunks[0]
    if region.interiors:
        if sum(Polygon(r).area for r in region.interiors) > 0.0001:
            return
        region = Polygon(region.exterior)
    if not solid(region):
        return
    corners = list(corners_at_contact(region, a, b, 145))
    crossing = solid(a) and solid(b) and through(a, b)
    if not crossing:
        for u, v in combinations(corners, 2):
            if not 3 < dist(u, v) < 165:
                continue
            line = LineString([u, v])
            if not region.contains(line):
                continue
            pieces = split(region, line).geoms
            if len(pieces) == 2 and all(map(solid, pieces)):
                yield tuple(pieces)
    # Four inward vertices bound a crossing. The two assignments must
    # alternate around it and continue along both sides of every arm.
    for quad in combinations(corners, 4):
        if any(dist(u, v) > 180 for u, v in combinations(quad, 2)):
            continue
        cell = Polygon(quad)
        if (
            not cell.is_valid
            or not 400 < cell.area < 11000
            or cell.convex_hull.area - cell.area > 0.01
        ):
            continue
        if not region.covers(cell):
            continue
        arms = list(polygons(region.difference(cell)))
        if len(arms) != 4:
            continue
        for other in range(1, 4):
            x = unary_union([cell, arms[0], arms[other]])
            y = unary_union(
                [cell, *(g for j, g in enumerate(arms) if j not in (0, other))]
            )
            if solid(x) and solid(y) and validate_cell([x, y], list(quad)):
                yield x, y


def alternatives(parts, bad, names):
    for i, j in combinations(range(len(parts)), 2):
        if not bad.intersection((i, j)):
            continue
        a, b = parts[i], parts[j]
        if a.is_empty or b.is_empty or not a.intersects(b):
            continue
        if (
            (i not in bad or j not in bad)
            and solid(a)
            and solid(b)
            and a.intersection(b).area < 0.01
        ):
            continue
        for x, y in pairs(a, b):
            if (
                x.intersection(a).area + y.intersection(b).area
                < y.intersection(a).area + x.intersection(b).area
            ):
                x, y = y, x
            if any(
                p.intersection(q).area < 0.52 * max(p.area, q.area)
                for p, q in ((x, a), (y, b))
            ):
                continue
            yield "外缘凹角重分", {i: x, j: y}


def coincident(parts, rows, model):
    """Rebuild overlapping candidates even if one owns almost no unique ink."""
    import numpy as np

    from engine.seam_review import contact_risks

    for risk in contact_risks(parts):
        i, j = [t - 1 for t in risk["strokes"]]
        a, b = parts[i], parts[j]
        if (
            not solid(a)
            or not solid(b)
            or a.intersection(b).area < 0.45 * min(a.area, b.area)
        ):
            continue
        for u, v in pairs(a, b):
            if min(u.area, v.area) < 1200:
                continue
            for x, y in ((u, v), (v, u)):
                if rows[i]["name"] == rows[j]["name"]:
                    # A same-name pair has no label signal for which part
                    # comes first. Require positive spatial support.
                    def middle(slot):
                        p = np.asarray(model[slot]["points"])
                        return (p.min(0) + p.max(0)) / 2

                    expected = middle(i) - middle(j)
                    measured = np.array(x.centroid.coords[0]) - y.centroid.coords[0]
                    if expected @ measured <= 0.5 * np.linalg.norm(
                        expected
                    ) * np.linalg.norm(measured):
                        continue
                trial = parts.copy()
                trial[i], trial[j] = x, y
                yield trial, i, j


def seated_crossings(parts, bad, names):
    """A sweep begins in the inside corner below a through crossbar."""
    from shapely.geometry import box

    from engine.width_transition import band

    for i in sorted(bad):
        arm = parts[i]
        if not solid(arm) or "横" not in names[i] and "折" not in names[i]:
            continue
        levels = band(arm, 0)
        if not levels:
            continue
        bottom, top = levels
        for j, stem in enumerate(parts):
            if names[j] != "竖" or not solid(stem) or not through(arm, stem):
                continue
            sides = band(stem, 1)
            if not sides:
                continue
            left, right = sides
            w = right - left
            for t, pie in enumerate(parts):
                if names[t] != "撇" or not solid(pie) or not arm.intersects(pie):
                    continue
                _, _, end, y = pie.bounds
                if abs(y - bottom) > 0.01 or abs(end - left) > 0.2 * w:
                    continue
                x = max(u for u, v in pie.exterior.coords if v == y)
                if not 0.25 * w < left - x < 1.5 * w:
                    continue
                zone = box(x, bottom - 1.65 * w, right, bottom)
                if not stem.covers(box(left, bottom - 1.65 * w, right, top)):
                    continue
                flat = arm.difference(zone).union(box(x, bottom, right, top))
                if not solid(flat) or not through(flat, stem):
                    continue
                sweep = pie.union(arm.intersection(zone)).difference(stem)
                if not solid(sweep) or not sweep.boundary.buffer(0.01).covers(
                    LineString([(x, bottom), (left, bottom)])
                ):
                    continue
                yield "贯穿横下撇头平接", {i: flat, j: stem, t: sweep}


def detached_arms(parts, bad, names):
    """Return a detached arm to the stroke it continues across a bar."""
    from shapely.geometry import box

    for i in sorted(bad):
        chunks = list(polygons(parts[i]))
        if len(chunks) == 2:
            for j in sorted(bad - {i}):
                for arm, keep in (chunks, chunks[::-1]):
                    if arm.intersection(parts[j]).length > 8:
                        yield "离散笔段接回邻笔", {i: keep, j: parts[j].union(arm)}
        if names[i] != "竖" or not solid(parts[i]):
            continue
        a = parts[i]
        for j in sorted(bad - {i}):
            if names[j] != "撇" or not solid(parts[j]):
                continue
            b = parts[j]
            y = b.bounds[1]
            base = sorted(a[0] for a in b.exterior.coords if a[1] == y)
            x, u = base[0], base[-1]
            if not 30 <= u - x <= 95 or b.bounds[2] - b.bounds[0] > 2 * (u - x):
                continue
            edges = list(a.exterior.coords)
            for p, q in pairwise(edges):
                if not (
                    15 < y - p[1] < 50
                    and p[1] == q[1]
                    and abs(min(p[0], q[0]) - x) < 9
                    and abs(max(p[0], q[0]) - u) < 9
                ):
                    continue
                bridge = Polygon([min(p, q), max(p, q), (u, y), (x, y)])
                if not any(
                    t != i and t != j and bridge.difference(bar).area < 0.001
                    for t, bar in enumerate(parts)
                ):
                    continue
                for e, f in pairwise(edges):
                    if e[0] != f[0] or abs(e[1] - f[1]) < 80 or not 40 < x - e[0] < 220:
                        continue
                    remainder = a.difference(box(e[0], a.bounds[1] - 1, u + 5, p[1]))
                    arm = a.difference(remainder)
                    pie = unary_union([b, bridge, arm])
                    if (
                        remainder.bounds[1] == a.bounds[1]
                        and solid(pie)
                        and solid(remainder)
                    ):
                        yield "跨横续接撇身", {i: remainder, j: pie}


def stacked_bars(parts, bad, names):
    """Resolve duplicate horizontal slots using aligned rows and the dot above."""
    for i in sorted(bad):
        if names[i] != "点":
            continue
        stop = i + 1
        while stop < len(names) and names[stop] == "横":
            stop += 1
        if stop - i < 3:
            continue
        base = parts[stop - 1]
        if not solid(base):
            continue
        x, y, X, Y = base.bounds
        w = X - x
        if w < 3 * (Y - y):
            continue

        def bar(g, w=w, x=x, X=X, y=y):
            l, b, r, t = g.bounds
            return (
                0.8 * w < r - l < 1.5 * w
                and abs(r + l - X - x) < 0.3 * w
                and 0 < t - b < 0.3 * w
                and b >= y - 0.1
            )

        rows = {}
        dots = []
        for j, g in enumerate(parts):
            for c in polygons(g):
                if bar(c):
                    rows[c.bounds] = c
                elif (
                    j in bad
                    and c.bounds[1] > Y
                    and abs(2 * c.centroid.x - X - x) < 0.25 * w
                    and c.bounds[2] - c.bounds[0] < 0.4 * w
                ):
                    dots.append((j, c))
        if not dots:
            continue

        def extras(i=i, bar=bar):
            yield None, None
            for j in sorted(bad):
                if j >= i or not solid(parts[j]):
                    continue
                g = parts[j]
                for p, q in combinations(corners_at_contact(g, g, g, 1), 2):
                    if not 0.1 < dist(p, q) < 65:
                        continue
                    line = LineString([p, q])
                    if not g.contains(line):
                        continue
                    pair = split(g, line).geoms
                    if len(pair) == 2:
                        for c in pair:
                            if bar(c):
                                yield j, c

        for j, extra in extras():
            pool = list(rows.values()) + ([extra] if extra is not None else [])
            pool.sort(key=lambda g: g.centroid.y)
            if len(pool) < stop - i - 1:
                continue
            stack = pool[: stop - i - 1][::-1]
            if any(a.bounds[1] < b.bounds[3] - 1 for a, b in pairwise(stack)):
                continue
            for t, dot in dots:
                if dot.centroid.y <= stack[0].centroid.y:
                    continue
                ink = unary_union(parts)
                stack = [
                    Polygon(c.exterior)
                    if c.interiors and ink.covers(Polygon(c.exterior))
                    else c
                    for c in stack
                ]
                group = unary_union([dot, *stack])
                change = dict(enumerate([dot, *stack], i))
                for a, g in enumerate(parts):
                    if a not in change and g.intersection(group).area > 1:
                        change[a] = g.difference(group)
                for a, c in list(change.items()):
                    if names[a] == "撇" and solid(c):
                        for b, h in enumerate(parts):
                            if (
                                b not in change
                                and names[b] == "横"
                                and 0 < c.intersection(h).area < 0.05 * c.area
                                and not through(c, h)
                            ):
                                change[a] = c.difference(h)
                                change[b] = h
                yield "平行横画由上至下归位", change


def nested_slots(parts, bad, names):
    """When a repeated stem consumes two slots, look for its missing peer at a side contact."""
    for i, j in combinations(sorted(bad), 2):
        if names[i] != names[j] or names[i] != "竖":
            continue
        a, b = parts[i], parts[j]
        if (
            not solid(a)
            or not solid(b)
            or a.intersection(b).area < 0.98 * min(a.area, b.area)
        ):
            continue
        stem = a.union(b)
        for t in sorted(bad - {i, j}):
            if t <= j or names[t] not in ("点", "平点", "横") or not solid(parts[t]):
                continue
            g = parts[t]
            if g.bounds[0] <= stem.bounds[2]:
                continue
            for p, q in combinations(corners_at_contact(g, g, g, 1), 2):
                if p[0] != q[0] or not 8 < dist(p, q) < 70:
                    continue
                seam = LineString([p, q])
                if not g.contains(seam):
                    continue
                chunks = split(g, seam).geoms
                if len(chunks) != 2:
                    continue
                left, right = sorted(chunks, key=lambda h: h.centroid.x)
                x, y, X, Y = left.bounds
                if Y - y > 2 * (X - x) and right.bounds[0] >= p[0]:
                    yield "重复竖与右侧分支重分", {i: stem, j: left, t: right}


def crossed_serifs(parts, bad, names):
    """Intersect the native serif slope with both levels of a crossing frame."""
    from shapely.geometry import box

    from engine.width_transition import band

    for i in sorted(bad):
        if not i or names[i - 1 : i + 2] != ["撇", "竖", "横折"]:
            continue
        pie, stem, fold = parts[i - 1 : i + 2]
        if not all(map(solid, (pie, stem, fold))) or not through(stem, pie):
            continue
        shaft = band(stem, 1)
        rails = band(fold, 0)
        if not shaft or not rails:
            continue
        x, X = shaft
        y, Y = rails
        top = max(stem.exterior.coords, key=lambda p: p[1])
        if top[0] != x or not y < Y < top[1] or top[1] - Y > X - x:
            continue
        end = max(
            (v for v in stem.exterior.coords if v[0] > x),
            key=lambda p: p[1],
            default=None,
        )
        if not end or end[1] < Y or top[1] <= end[1]:
            continue
        u = x + (Y - top[1]) * (end[0] - x) / (end[1] - top[1])
        if not X < u < X + 0.35 * (X - x):
            continue
        left = [
            min((p[0] for p in fold.exterior.coords if p[1] == h), default=None)
            for h in rails
        ]
        if (
            None in left
            or not X <= left[0] <= X + (X - x)
            or not u <= left[1] <= u + 2 * (X - x)
        ):
            continue
        base = y - 4
        axis = stem.difference(box(x - 2, base, stem.bounds[2] + 2, top[1] + 1))
        head = Polygon([(x, base), top, (u, Y), (X, y), (X, base)])
        if not head.is_valid:
            continue
        restored = axis.union(head)
        extension = Polygon([(u, Y), (X, y), (left[0], y), (left[1], Y)])
        if not extension.is_valid:
            continue
        horizontal = fold.union(extension).difference(pie)
        if solid(restored) and solid(horizontal) and through(restored, pie):
            yield (
                "沿原字衬线与框横重建交叉",
                {i - 1: pie, i: restored, i + 1: horizontal},
            )


def touching_pairs(parts, bad):
    """Revisit a shared cut even when its opposite stroke passed in isolation."""
    from engine.contact_recut import neck

    for i, j in combinations(range(len(parts)), 2):
        if not bad.intersection((i, j)):
            continue
        a, b = parts[i], parts[j]
        if (
            not solid(a)
            or not solid(b)
            or not a.touches(b)
            or a.intersection(b).length < 1
        ):
            continue
        for x, y, _ in neck(a, b, 0.5, 210, 205):
            if all(
                new.intersection(old).area > 0.6 * max(new.area, old.area)
                for new, old in ((x, a), (y, b))
            ):
                yield "共边凹点重接", {i: x, j: y}


RAIL_CROSSING = "沿横画上下缘续接撇头"


def continuous_sweep(p, cap, base, rail):
    """Check the two banks and the direction just outside the obscured strip."""
    low, high = base[0][1], rail[0][1]
    width = base[-1][0] - base[0][0]
    top_width = rail[-1][0] - rail[0][0]
    if not 0.75 * width <= top_width <= 1.25 * width:
        return False
    rise = high - low
    dx = (rail[0][0] + rail[-1][0] - base[0][0] - base[-1][0]) / 2
    if not -0.08 * width <= dx <= 1.2 * rise:
        return False
    for poly, edge, sign in ((p, base, -1), (cap, rail, 1)):
        y = edge[0][1] + sign * 0.5 * rise
        x = (edge[0][0] + edge[-1][0] + sign * dx) / 2
        section = poly.intersection(LineString([(x - width, y), (x + width, y)]))
        if (
            section.geom_type != "LineString"
            or section.is_empty
            or not 0.6 * width <= section.length <= 1.5 * width
            or abs(section.centroid.x - x) > 0.23 * width
        ):
            return False
    return True


def cap_across_rail(parts, bad, names):
    """Rejoin a sweep clipped at the lower edge to a protrusion above the bar."""
    from shapely.geometry import box

    from engine.width_transition import band

    for i, bar in enumerate(parts):
        if not solid(bar) or not (names[i].startswith("横") or names[i] == "竖折"):
            continue
        levels = band(bar, 0)
        if not levels:
            continue
        low, high = levels
        if bar.bounds[3] <= high:
            continue
        for j, p in enumerate(parts):
            if i not in bad and j not in bad:
                continue
            if names[j] not in ("撇", "平撇") or not solid(p) or p.bounds[3] != low:
                continue
            base = sorted(v for v in p.exterior.coords if v[1] == low)
            w = base[-1][0] - base[0][0]
            if w < high - low:
                continue
            for cap in polygons(
                bar.intersection(box(bar.bounds[0], high, bar.bounds[2], bar.bounds[3]))
            ):
                rail = sorted(v for v in cap.exterior.coords if v[1] == high)
                if (
                    len(rail) < 2
                    or max(
                        abs(u[0] - v[0])
                        for u, v in [(base[0], rail[0]), (base[-1], rail[-1])]
                    )
                    > 0.45 * w
                ):
                    continue
                if not continuous_sweep(p, cap, base, rail):
                    continue
                wedge = Polygon([rail[0], rail[-1], base[-1], base[0]])
                if not bar.covers(wedge):
                    continue
                flat = bar.difference(cap)
                sweep = unary_union([p, cap, wedge])
                # The raised end of a fold is not the head of a sweep.
                flank = high - low
                edge = LineString(
                    [(rail[0][0] - flank, high), (rail[-1][0] + flank, high)]
                )
                if (
                    solid(flat)
                    and solid(sweep)
                    and flat.boundary.covers(edge)
                    and through(flat, sweep)
                ):
                    yield RAIL_CROSSING, {i: flat, j: sweep}


def verified_crossing(changes, before, after):
    """Only retain an improved draft if the crossing and both strokes passed."""
    old = {i for i, r in enumerate(before, 1) if r["reason"]}
    new = {i for i, r in enumerate(after, 1) if r["reason"]}
    return new < old and any(
        c.get("rule") == RAIL_CROSSING
        and old.intersection(c["strokes"])
        and new.isdisjoint(c["strokes"])
        for c in changes
    )


def restore_bars(parts, bad, names):
    """Recover a rail cut by a crossing or assigned to one of its neighbours."""
    from shapely.geometry import box

    from engine.width_transition import band

    for i in sorted(bad):
        p = parts[i]
        if not solid(p):
            continue
        if names[i] == "撇折":
            pts = list(p.simplify(0.1).exterior.coords)
            for a, b, c in zip(pts, pts[1:], pts[2:]):
                if (
                    abs(a[1] - c[1]) > 0.1
                    or not 10 < a[1] - b[1] < 20
                    or not 48 < abs(a[0] - c[0]) < 85
                ):
                    continue
                notch = Polygon([a, b, c])
                if notch.area > 200 and notch.intersection(p).area < 0.001:
                    yield "交叉内补平横缘", {i: p.union(notch)}
        if names[i] not in ("竖", "捺", "点"):
            continue
        for j, q in enumerate(parts):
            if names[j] != "横" or not solid(q):
                continue
            h = band(q, 0)
            if not h:
                continue
            lo, hi = h
            l, _, r, _ = q.bounds
            x, y, X, Y = p.bounds
            if names[i] == "竖":
                v = band(p, 1)
                if not v:
                    continue
                a, b = v
                if abs(r - a) < 0.01 and X > b + 60 and y < lo and Y > hi:
                    arm = p.intersection(box(b, lo, X, Y)).buffer(0)
                    if (
                        arm.area
                        and arm.bounds[3] < hi + 80
                        and arm.covers(box(b, lo, b + 30, hi))
                    ):
                        yield (
                            "跨竖合并横段",
                            {
                                i: p.difference(arm),
                                j: q.union(box(a, lo, b, hi)).union(arm),
                            },
                        )
            elif abs(y - lo) < 0.01 and X <= r and x < l - 60:
                arm = p.intersection(box(x, lo, l, hi))
                if arm.covers(box(x + 20, lo, l - 20, hi)):
                    yield "续接横画左段", {i: p.difference(arm), j: q.union(arm)}
            elif abs(Y - hi) < 0.01 and x < l - 60 and y < lo:
                arm = p.intersection(box(x, lo, r, hi)).buffer(0)
                if arm.covers(box(x + 20, lo, l - 20, hi)):
                    yield "续接横画左段", {i: p.difference(arm), j: q.union(arm)}


def sweep_over_stem(parts, bad, names):
    """A stem's sloping crown can project through the upper bank of a sweep."""
    from engine.width_transition import band

    for i in sorted(bad):
        p = parts[i]
        if names[i] not in ("横撇", "撇", "平撇") or not solid(p):
            continue
        pts = list(p.simplify(0.1).exterior.coords)[:-1]
        for j, s in enumerate(parts):
            if names[j] != "竖" or not solid(s) or not p.intersects(s):
                continue
            v = band(s, 1)
            if not v:
                continue
            x, X = v
            w = X - x
            top = max(s.exterior.coords, key=lambda c: c[1])
            if not X <= top[0] < X + 0.4 * w:
                continue
            for t, b in enumerate(pts):
                a, c = sorted((pts[t - 1], pts[(t + 1) % len(pts)]))
                if not (
                    abs(a[0] - x) < 0.1
                    and abs(b[0] - x) < 0.1
                    and a[1] < c[1] < b[1]
                    and x < c[0] < X
                    and 0.2 * w < b[1] - a[1] < w
                    and 0 < b[1] - top[1] < w
                ):
                    continue
                tip = Polygon([a, b, c])
                if not p.buffer(0.01).covers(tip):
                    continue
                lower = max(
                    (q for q in s.exterior.coords if abs(q[0] - x) < 0.1),
                    key=lambda q: q[1],
                    default=None,
                )
                if not lower or lower[1] >= a[1]:
                    continue
                bridge = Polygon([lower, b, c, top])
                if bridge.is_valid and bridge.difference(p.union(s)).area < 0.001:
                    # Preserve the outside vertices exactly. The previous cut may
                    # contain nearly collinear points off the chord.
                    seam = [
                        q
                        for q in s.exterior.coords
                        if q[1] >= lower[1]
                        and LineString([lower, top]).distance(Point(q)) < 0.1
                    ]
                    restored = s.union(
                        Polygon([lower, b, c, top, *sorted(seam, reverse=True)]).buffer(
                            0
                        )
                    )
                    if restored.geom_type == "Polygon":
                        yield (
                            "沿撇身两缘续接竖头",
                            {i: p.difference(tip), j: Polygon(restored.exterior)},
                        )


def broken_axes(parts, bad, names):
    """Assemble a straight shaft across stacked bars sharing both x coordinates."""
    from shapely.geometry import box

    from engine.width_transition import band

    for i in sorted(bad):
        p = parts[i]
        if p.geom_type == "MultiPolygon" and len(p.geoms) == 2:
            for j in sorted(bad):
                if not parts[j].is_empty:
                    continue
                for a, b in (p.geoms, reversed(p.geoms)):
                    yield "独立墨区归还空笔", {i: a, j: b}
        if not solid(p):
            continue
        if names[i] == "竖":
            v = band(p, 1)
            if not v:
                continue
            a, b = v
            _, y, _, Y = p.bounds
            for j in sorted(bad):
                if names[j] != "横" or not parts[j].is_empty:
                    continue
                for lo, hi in rails(p):
                    cell = box(a, lo, b, hi)
                    if not p.covers(cell) or not y < lo < hi < Y:
                        continue
                    arms = list(polygons(p.difference(cell)))
                    if len(arms) != 4:
                        continue
                    arm = [q for q in arms if q.bounds[2] <= a or q.bounds[0] >= b]
                    if len(arm) == 2:
                        stem = unary_union([cell] + [q for q in arms if q not in arm])
                        rail = unary_union([cell] + arm)
                        change = {i: stem, j: rail}
                        # In a horizontal–vertical–horizontal stack the
                        # through bar precedes a lower bar seated at the foot.
                        if j == i + 1 and i and names[i - 1] == "横":
                            foot = parts[i - 1]
                            if (
                                solid(foot)
                                and foot.bounds[3] < lo
                                and foot.bounds[0] < a < b < foot.bounds[2]
                                and foot.distance(stem) < 0.01
                            ):
                                change[i - 1], change[j] = rail, foot
                        yield "独立横竖复原交叉", change
        if names[i] != "横":
            continue
        v = band(p, 1)
        h = band(p, 0)
        if not v or not h:
            continue
        a, b = v
        if not 45 < b - a < 85:
            continue
        for j, q in enumerate(parts):
            if names[j] != "竖" or not solid(q) or band(q, 1) != v:
                continue
            bars = {
                t: bar
                for t, bar in enumerate(parts)
                if names[t] == "横"
                and t in bad
                and solid(bar)
                and band(bar, 1) == v
                and band(bar, 0)
            }
            if len(bars) < 2 or min(bars) != i:
                continue
            start = max(band(bar, 0)[0] for bar in bars.values())
            shaft = box(a, q.bounds[1], b, start)
            if (
                not q.bounds[3] < start
                or shaft.difference(unary_union(parts)).area > 0.001
            ):
                continue
            change = {j: shaft}
            for t, bar in bars.items():
                lo, hi = band(bar, 0)
                change[t] = bar.difference(shaft).union(box(a, lo, b, hi))
            for t, other in enumerate(parts):
                if (
                    t not in change
                    and other.intersection(shaft).area > 0.001
                    and through(shaft, other)
                ):
                    change[t] = other
            yield "贯穿多横续接同轴竖", change


def interrupted_banks(parts, bad, names):
    """Reconnect a serif to a flat bar, or a shaft broken at a sweep."""
    from shapely.geometry import box

    from engine.width_transition import band

    for i in sorted(bad):
        p = parts[i]
        if names[i] == "点" and solid(p):
            for j, q in enumerate(parts):
                if names[j] != "横" or not solid(q) or p.distance(q) > 0.01:
                    continue
                h = band(q, 0)
                if not h:
                    continue
                lo, hi = h
                if abs(lo - p.bounds[1]) > 0.1 or p.bounds[2] < q.bounds[2] + 50:
                    continue
                ys = {y for x, y in p.exterior.coords if hi + 30 < y < hi + 85}
                for y in sorted(ys, reverse=True):
                    line = LineString([(p.bounds[0] - 1, y), (p.bounds[2] + 1, y)])
                    neck = line.intersection(p)
                    if neck.is_empty or not 0.5 < neck.length < 8:
                        continue
                    a, b = p.bounds[0], p.bounds[2]
                    top = p.intersection(box(a, y, b, p.bounds[3])).buffer(0)
                    cap = p.difference(top)
                    if (
                        solid(top)
                        and solid(cap)
                        and cap.covers(box(q.bounds[2], lo, q.bounds[2] + 25, hi))
                    ):
                        yield "细颈分离点与横尾", {i: top, j: q.union(cap)}
        if names[i] != "竖" or p.geom_type != "MultiPolygon" or len(p.geoms) != 2:
            continue
        lower, upper = sorted(p.geoms, key=lambda a: a.bounds[1])
        v = band(lower, 1)
        if not v or v != band(upper, 1):
            continue
        a, b = v
        for j, q in enumerate(parts):
            if (
                names[j] != "撇"
                or not solid(q)
                or abs(q.bounds[3] - upper.bounds[1]) > 0.01
            ):
                continue
            for t, bar in enumerate(parts):
                if names[t] != "横" or not solid(bar):
                    continue
                h = band(bar, 0)
                if (
                    not h
                    or h[0] != q.bounds[3]
                    or not bar.covers(box(a, h[0], b, h[1]))
                ):
                    continue
                stem = (
                    upper.difference(
                        box(upper.bounds[0] - 1, h[0] - 1, upper.bounds[2] + 1, h[1])
                    )
                    .union(lower)
                    .union(box(a, lower.bounds[3] - (b - a) * 1.5, b, h[1]))
                )
                yield "上下竖段同轴接回", {i: stem, j: q.difference(stem), t: bar}


def stacked_folds(parts, bad, names):
    """Split a counter bar off an upper frame and reconnect the lower roof."""
    from shapely.geometry import box

    from engine.width_transition import band

    for i in sorted(bad):
        frame = parts[i]
        if names[i] != "横折" or not solid(frame):
            continue
        v = band(frame, 1)
        if not v:
            continue
        for lo, hi in rails(frame):
            x = frame.bounds[0]
            a = v[0]
            if a - x < 120 or hi > frame.bounds[3] - 50:
                continue
            rail = box(x, lo, a, hi)
            if not frame.covers(rail):
                continue
            upper = frame.difference(rail)
            if not solid(upper):
                continue
            for j in sorted(bad):
                hook = parts[j]
                if (
                    names[j] != "横折钩"
                    or j <= i
                    or not solid(hook)
                    or hook.bounds[3] >= lo
                ):
                    continue
                for t in range(i + 1, j):
                    roof = parts[t]
                    if (
                        names[t] != "横"
                        or not solid(roof)
                        or roof.boundary.intersection(hook.boundary).length < 20
                    ):
                        continue
                    for proposal in complete_frame(i, upper, parts, names, bad):
                        yield (
                            "上下折部归还框内横画",
                            {**proposal, t: rail, j: hook.union(roof)},
                        )


def complete_frame(i, upper, parts, names, bad):
    if i == 0 or names[i - 1] != "点" or i - 1 not in bad:
        yield {i: upper}
        return
    roof = parts[i - 1]
    if not solid(roof) or upper.boundary.intersection(roof.boundary).length < 20:
        return
    for t in sorted(bad):
        p = parts[t]
        if t >= i - 1 or p.geom_type != "MultiPolygon" or len(p.geoms) != 2:
            continue
        for piece, dot in (p.geoms, reversed(p.geoms)):
            if dot.bounds[1] > roof.bounds[3]:
                yield {i: upper.union(roof), i - 1: dot, t: piece}
