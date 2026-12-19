"""Generate local partitions from the outside silhouette of two strokes."""

from itertools import combinations, pairwise
from math import dist

from shapely.geometry import LineString, Polygon
from shapely.ops import split, unary_union

from engine.contact_recut import corners_at_contact
from engine.joint_regions import polygons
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


def cap_across_rail(parts, bad, names):
    """Rejoin a sweep clipped at the lower edge to a protrusion above the bar."""
    from shapely.geometry import box

    from engine.width_transition import band

    for i in sorted(bad):
        bar = parts[i]
        if not solid(bar) or not names[i].startswith("横"):
            continue
        levels = band(bar, 0)
        if not levels:
            continue
        low, high = levels
        for j, p in enumerate(parts):
            if names[j] != "撇" or not solid(p) or p.bounds[3] != low:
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
                wedge = Polygon([rail[0], rail[-1], base[-1], base[0]])
                if not bar.covers(wedge):
                    continue
                flat = bar.difference(cap)
                sweep = unary_union([p, cap, wedge])
                if solid(flat) and solid(sweep) and through(flat, sweep):
                    yield "沿横画上下缘续接撇头", {i: flat, j: sweep}
