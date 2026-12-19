"""Rebuild short contacts from exposed corners, keeping full through crossings."""

from itertools import combinations
from math import dist

from joint_seam import solid
from shapely.geometry import LineString, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import split, unary_union


def corners_at_contact(ink, a, b, radius):
    if not solid(ink):
        return
    pts = list(orient(ink, 1).exterior.coords)[:-1]
    for i, p in enumerate(pts):
        u, v = pts[i - 1], pts[(i + 1) % len(pts)]
        cross = (p[0] - u[0]) * (v[1] - p[1]) - (p[1] - u[1]) * (v[0] - p[0])
        if (
            cross < -0.2 * dist(p, u) * dist(p, v)
            and max(a.distance(Point(p)), b.distance(Point(p))) < radius
        ):
            yield p


def neck(a, b, low, high, radius):
    ink = a.union(b)
    for p, q in combinations(corners_at_contact(ink, a, b, radius), 2):
        if not low < dist(p, q) < high:
            continue
        line = LineString([p, q])
        if not ink.contains(line):
            continue
        pieces = split(ink, line).geoms
        if len(pieces) != 2:
            continue
        left, right = sorted(pieces, key=lambda g: -g.intersection(a).area)
        if all(
            solid(g) and g.symmetric_difference(old).area < 0.9 * old.area
            for g, old in ((left, a), (right, b))
        ):
            yield left, right, line


def crossing(stem, bar, band):
    xs, ys = band(stem, 1), band(bar, 0)
    if not xs or not ys:
        return
    l, r = xs
    lo, hi = ys
    cell = box(l, lo, r, hi)
    if (
        stem.bounds[1] >= lo - 20
        or stem.bounds[3] <= hi + 20
        or bar.bounds[2] <= r + 20
        or not stem.covers(cell)
    ):
        return
    # A detached left arm has both rails at exactly the same levels as
    # the right one. Restore it to the bar before filling the crossing.
    if abs(bar.bounds[0] - r) < 0.01:
        arm = stem.intersection(box(stem.bounds[0], lo, l, hi))
        if not solid(arm) or arm.bounds[0] > l - 40:
            return
        stem = stem.difference(arm)
        bar = unary_union([bar, cell, arm])
    elif bar.bounds[0] < l - 20:
        bar = bar.union(cell)
    if solid(stem) and solid(bar) and bar.intersection(stem).equals(cell):
        return stem, bar


def proposals(names, parts, failed, band):
    for i in range(len(parts)):
        if names[i : i + 3] == ["横撇", "竖钩", "横"] and i in failed:
            for fold, stem, line in neck(*parts[i : i + 2], 15, 48, 45):
                if line.bounds[3] - line.bounds[1] > 12:
                    continue
                cross = crossing(stem, parts[i + 2], band)
                if cross:
                    yield [i, i + 1, i + 2], [fold, *cross]
        if names[i : i + 4] == ["横", "竖", "横", "撇"] and {i, i + 3} <= failed:
            for bar, pie, line in neck(parts[i], parts[i + 3], 2, 25, 155):
                if line.bounds[0] < parts[i + 1].bounds[2]:
                    continue
                cross = crossing(parts[i + 1], bar, band)
                if cross:
                    yield [i, i + 1, i + 3], [cross[1], cross[0], pie]
        if names[i : i + 2] == ["横折", "横"] and i + 1 in failed:
            for fold, bar, line in neck(*parts[i : i + 2], 18, 46, 50):
                if (
                    line.bounds[2] - line.bounds[0] < 0.01
                    and abs(bar.bounds[2] - line.bounds[2]) < 0.01
                ):
                    yield [i, i + 1], [fold, bar]
        if names[i] == "竖" and i in failed:
            # The foot touches a falling head; a third stroke can be
            # caught in the same group of faces. Separate outside-in.
            if names[i + 1 : i + 4] == ["横"] * 3 and i + 3 in failed:
                for j in sorted(failed):
                    if j <= i + 3 or names[j] != "撇折":
                        continue
                    combined = parts[i].union(parts[j])
                    for rest, bar, line in neck(combined, parts[i + 3], 18, 46, 50):
                        if line.bounds[2] - line.bounds[0] > 0.01:
                            continue
                        for stem, fold in divide_foot(rest, parts[i], parts[j]):
                            yield [i, i + 3, j], [stem, bar, fold]
            if names[i + 1 : i + 2] == ["撇"]:
                for j in range(i + 2, len(parts)):
                    if names[j] != "捺" or not parts[i].intersects(parts[j]):
                        continue
                    rest = unary_union([parts[i], parts[i + 1], parts[j]])
                    if rest.geom_type != "Polygon" or any(
                        Polygon(r).area > 0.001 for r in rest.interiors
                    ):
                        continue
                    for stem, lower in divide_foot(
                        Polygon(rest.exterior), parts[i], parts[i + 1].union(parts[j])
                    ):
                        for pie, na in divide_foot(
                            lower, parts[i + 1], parts[j], diagonal=True
                        ):
                            yield [i, i + 1, j], [stem, pie, na]
        if i not in failed:
            continue
        if names[i] == "横钩":
            for j in sorted(failed):
                if j <= i or names[j] != "横折" or not parts[i].intersects(parts[j]):
                    continue
                for hook, fold, line in neck(parts[i], parts[j], 12, 42, 70):
                    if (
                        line.bounds[1] == hook.bounds[1]
                        and line.bounds[3] < fold.bounds[3]
                    ):
                        yield [i, j], [hook, fold]
        if names[i] == "竖":
            xs = band(parts[i], 1)
            if not xs:
                continue
            for j, bar in enumerate(parts):
                if names[j] != "横" or not bar.intersects(parts[i]):
                    continue
                ys = band(bar, 0)
                if not ys or not (
                    bar.bounds[0] < xs[0] - 25
                    and bar.bounds[2] > xs[1] + 25
                    and parts[i].bounds[1] < ys[0] - 25
                    and parts[i].bounds[3] > ys[1] + 25
                ):
                    continue
                # Only fill a small notch in an otherwise straight side.
                # Extend from the interior to avoid squaring a tilted edge.
                cell = box(sum(xs) / 2, ys[0], xs[1], ys[1])
                missing = cell.difference(parts[i])
                if (
                    0.1 < missing.area < cell.area * 0.04
                    and bar.covers(missing)
                    and abs(missing.bounds[2] - xs[1]) < 0.01
                    and parts[i]
                    .boundary.buffer(0.01)
                    .covers(LineString([(xs[1], ys[0] - 12), (xs[1], ys[0])]))
                    and parts[i]
                    .boundary.buffer(0.01)
                    .covers(LineString([(xs[1], ys[1]), (xs[1], ys[1] + 12)]))
                ):
                    yield [i, j], [parts[i].union(cell), bar]


def divide_foot(ink, a, b, diagonal=False):
    near = corners_at_contact(ink, a, b, 60)
    for p, q in combinations(sorted(near), 2):
        dx, dy = q[0] - p[0], q[1] - p[1]
        if not 10 < dx < 56 or not (
            0.5 * dx < dy < 1.5 * dx if diagonal else abs(dy) < 0.3 * dx
        ):
            continue
        pieces = split(ink, LineString([p, q])).geoms
        if len(pieces) == 2:
            u, v = sorted(pieces, key=lambda g: -g.intersection(a).area)
            if all(
                solid(g) and g.symmetric_difference(old).area < 0.35 * old.area
                for g, old in ((u, a), (v, b))
            ):
                yield u, v


def terminal_contacts(names, parts, failed, _band):
    """Geometric corrections independent of model coverage. Keep review status."""
    for i in sorted(failed):
        a = parts[i]
        if names[i : i + 3] == ["横斜钩", "平撇", "平点"]:
            # The dot begins on the exposed edge of the descending shaft.
            b = parts[i + 2]
            if a.intersection(b).area > 0.001:
                continue
            for hook, dot, line in neck(a, b, 12, 40, 45):
                x, y, r, t = line.bounds
                if (
                    r - x < 0.1 * (t - y)
                    and line.length * 2 < a.intersection(b).length
                    and abs(dot.bounds[0] - x) < 0.01
                    and a.covers(hook)
                    and dot.bounds[3] <= t + 0.01
                    and hook.bounds[1] < y - 50
                    and hook.bounds[3] > t + 50
                ):
                    yield [i, i + 2], [hook, dot]
        if names[i : i + 3] == ["竖折折钩", "竖", "撇"]:
            b = parts[i + 2]
            if a.intersection(b).area > 0.001 or not b.intersects(a):
                continue
            for fold, pie, line in neck(a, b, 16, 60, 40):
                x, y, r, t = line.bounds
                if (
                    t - y < 0.01
                    and abs(pie.bounds[3] - y) < 0.01
                    and abs(parts[i + 1].bounds[0] - r) < 0.01
                    and fold.boundary.buffer(0.01).covers(
                        LineString([(x - 35, y), (r + 35, y)])
                    )
                    and a.difference(fold).area > 1
                    and fold.difference(a).area < 0.001
                ):
                    yield [i, i + 2], [fold, pie]
        if i and names[i - 1 : i + 1] == ["撇", "横撇"]:
            b = parts[i - 1]
            # A copied cap lies completely to the left of the two rails.
            if a.intersection(b).area < 1:
                continue
            for fold, pie, line in neck(a, b, 18, 60, 55):
                (x, y), (r, t) = sorted(line.coords)
                if (
                    18 < t - y < 46
                    and 0 < r - x < 50
                    and fold.bounds[2] > r + 80
                    and a.intersection(b).bounds[2] <= r + 0.01
                    and fold.boundary.buffer(0.01).covers(
                        LineString([(x, y), (r + 40, y)])
                    )
                    and fold.boundary.buffer(0.01).covers(
                        LineString([(r, t), (r + 40, t)])
                    )
                ):
                    yield [i - 1, i], [pie, fold]
