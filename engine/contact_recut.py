"""Rebuild short contacts from exposed corners, keeping full through crossings."""

from itertools import combinations
from math import dist

if __package__:
    from .joint_seam import solid
else:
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
    # Polygonization can leave a subpixel hole where two bridges meet.
    ink = a.union(b)
    if ink.geom_type == "Polygon" and ink.interiors and sum(Polygon(r).area for r in ink.interiors) < .0001:
        ink = Polygon(ink.exterior)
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


def crossed_horizontal(fold, pie, band):
    """Require both rails to continue past both sides of a genuine crossing."""
    from engine.seam_review import through

    if not solid(fold) or not solid(pie):
        return False
    levels = band(fold, 0)
    if not levels or not through(fold, pie):
        return False
    lo, hi = levels
    cell = fold.intersection(pie)
    if (
        not solid(cell)
        or abs(cell.bounds[1] - lo) > 0.01
        or abs(cell.bounds[3] - hi) > 0.01
    ):
        return False
    rail = fold.boundary.buffer(0.01)
    for y in levels:
        edge = cell.intersection(LineString([(fold.bounds[0], y), (fold.bounds[2], y)]))
        if edge.geom_type != "LineString" or edge.length < 0.5 * (hi - lo):
            return False
        if not rail.covers(
            LineString(
                [(edge.bounds[0] - (hi - lo), y), (edge.bounds[2] + (hi - lo), y)]
            )
        ):
            return False
    return True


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
            if crossed_horizontal(a, b, _band):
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


def inspect_endpoints(names, ps, change, good, band):
    """Use the two reentrant corners to separate a contact, never a crossing."""
    for i, name in enumerate(names):
        if not good(ps[i]):
            continue
        if name == "横" and names[i + 1 : i + 2] == ["撇"] and good(ps[i + 1]):
            bar, fall = ps[i : i + 2]
            levels = band(bar, 0)
            if not levels or bar.intersection(fall).area < 1:
                continue
            lo, hi = levels
            # A long, nearly vertical falling stroke starts just above the bar.
            if not (
                fall.bounds[1] < lo - 100
                and fall.bounds[0] < bar.bounds[0] + 1
                and fall.bounds[2] < bar.centroid.x
            ):
                continue
            for a, b, line in neck(bar, fall, 15, 55, 110):
                x, y, X, Y = line.bounds
                if (
                    abs(y - lo) < 0.01
                    and abs(Y - hi) < 0.01
                    and abs(a.bounds[0] - x) < 0.01
                    and abs(b.bounds[2] - X) < 0.01
                    and hi + 10 < b.bounds[3] < hi + 65
                    and X - x < hi - lo
                    and line.distance(Point(X, Y)) < 0.01
                ):
                    if change("横头与竖撇衬线平接", [i, i + 1], [a, b], min_delta=0.01):
                        break
        if name != "竖":
            continue
        if (
            names[i + 1 : i + 4] == ["竖", "横", "横"]
            and names[i + 4 : i + 5] == ["横"]
            and good(ps[i + 4])
        ):
            stem, rise = ps[i], ps[i + 4]
            rails = band(stem, 1)
            if not rails or not stem.intersects(rise):
                continue
            x, X = rails
            if not (
                rise.bounds[0] < x - 15
                and rise.bounds[2] > X + 45
                and stem.bounds[3] > rise.bounds[3] + 50
            ):
                continue
            for a, b, line in neck(stem, rise, 30, 110, 85):
                l, y, r, Y = line.bounds
                if (
                    abs(l - x) < 0.01
                    and abs(r - X) < 0.01
                    and 0 < Y - y < 0.6 * (r - l)
                    and line.distance(Point(l, y)) < 0.01
                    and abs(a.bounds[1] - y) < 0.01
                    and abs(a.area - stem.area) < 0.12 * stem.area
                ):
                    if change("竖脚沿提画上缘收齐", [i, i + 4], [a, b], min_delta=0.01):
                        break
        for j in range(i + 1, len(names) - 1):
            if names[j : j + 2] != ["点", "横"] or not good(ps[j]):
                continue
            stem, dot = ps[i], ps[j]
            if (
                not stem.intersects(dot)
                or stem.bounds[3] < dot.bounds[3] + 60
                or dot.bounds[1] > stem.bounds[1] + 1
                or not dot.intersects(ps[j + 1])
            ):
                continue
            for a, b, line in neck(stem, dot, 1, 22, 140):
                x, y, X, Y = line.bounds
                if (
                    Y - y < 0.4 * (X - x)
                    and abs(x - a.bounds[0]) < 0.1
                    and abs(y - a.bounds[1]) < 3
                    and b.bounds[0] < x - 12
                    and b.bounds[2] > X + 20
                    and y - b.bounds[1] > 40
                    and 0 < b.bounds[3] - Y < 20
                ):
                    if change("竖脚与点头短接", [i, j], [a, b], min_delta=0.01):
                        break


def inspect_three_way(names, ps, change, good, band):
    """A stem and a falling stroke meet the same horizontal underside."""
    for i in range(len(ps) - 2):
        if names[i] not in ("横", "横钩") or names[i + 1 : i + 3] != ["竖钩", "撇"]:
            continue
        bar, stem, pie = ps[i : i + 3]
        if not all(good(g) for g in (bar, stem, pie)):
            continue
        levels, rails = band(bar, 0), band(stem, 1)
        if not levels or not rails:
            continue
        y, h = levels
        x, r = rails
        w = r - x
        if not (
            w > 0
            and bar.bounds[0] < x - w
            and bar.bounds[2] > r + w
            and abs(stem.bounds[2] - r) < 0.01
            and abs(pie.bounds[2] - x) < 0.01
        ):
            continue
        meet = stem.boundary.intersection(pie.boundary)
        if meet.is_empty or not 0.3 * w < meet.length < 1.5 * w:
            continue
        l, b, u, t = meet.bounds
        if not (
            abs(u - x) < 0.01
            and x - w < l < x
            and b < y < t < h
            and abs(pie.bounds[3] - t) < 0.01
            and abs(stem.bounds[3] - t) < 0.01
        ):
            continue
        # Split the three-way joint at the intersection of the two rails.
        region = box(x - 1.5 * w, b, r, y)
        cap = box(x - 1.5 * w, y, r, h)
        ink = unary_union([bar, stem, pie])
        if not ink.buffer(0.001).covers(box(x, b, r, t)):
            continue
        after = [
            bar.union(ink.intersection(cap)),
            stem.difference(region.union(cap)).union(box(x, b, r, y)),
            pie.difference(region.union(cap)).union(
                ink.intersection(box(x - 1.5 * w, b, x, y))
            ),
        ]
        change("三笔共接横缘与竖缘对齐", [i, i + 1, i + 2], after, min_delta=0.01)


def inspect_oblique_contacts(names, ps, change, good, apply):
    """Look for a clipped corner alongside a short, exposed two-anchor cut."""
    for i, j in combinations(range(len(ps)), 2):
        pair = names[i], names[j]
        if pair not in {
            ("平撇", "弯钩"),
            ("横折", "横"),
            ("竖", "横折钩"),
            ("横撇", "竖钩"),
            ("撇", "撇"),
        }:
            continue
        a, b = ps[i], ps[j]
        if not good(a) or not good(b) or not a.intersects(b):
            continue
        common = a.intersection(b)
        if common.area > 0.001 or not 20 < common.length < 105:
            continue
        x, y, X, Y = common.bounds
        for p, q, l in neck(a, b, 3, 50, 65):
            if (
                max(
                    p.symmetric_difference(a).area / a.area,
                    q.symmetric_difference(b).area / b.area,
                )
                > 0.18
            ):
                continue
            u, v, U, V = l.bounds
            if l.distance(common) > 0.1 or abs(p.area - a.area) < 10:
                continue
            if pair == ("平撇", "弯钩"):
                valid = (
                    X - x < 2
                    and U - u > 10
                    and V - v > 8
                    and l.length < 0.75 * common.length
                    and p.area < a.area
                )
            elif pair == ("横折", "横"):
                valid = (
                    X - x > 20
                    and Y - y > 42
                    and U - u < 0.01
                    and 20 < V - v < 40
                    and abs(U - q.bounds[2]) < 0.01
                    and abs(u - x) < 0.01
                    and p.area > a.area
                )
            elif pair == ("竖", "横折钩"):
                valid = (
                    X - x > 25
                    and Y - y > 40
                    and 0 < U - u < 20
                    and 20 < V - v < 40
                    and abs(u - X) < 0.01
                    and abs(v - y) < 0.01
                    and p.area > a.area
                )
            elif pair == ("横撇", "竖钩"):
                # The joint repair in proposals restores the crossing of the
                # next horizontal too. Only diagnose this pair in isolation.
                if apply:
                    continue
                valid = (
                    X - x < 2
                    and 20 < U - u < 45
                    and V - v < 6
                    and abs(V - Y) < 0.01
                    and abs(p.bounds[1] - v) < 0.01
                    and abs(q.bounds[3] - V) < 15
                )
            else:
                valid = (
                    common.length > 60
                    and l.length < 10
                    and abs(q.bounds[3] - V) < 0.01
                    and p.area > q.area
                )
            if valid and change("斜接缝沿原字凹角收齐", [i, j], [p, q], min_delta=0.01):
                break


def inspect_rail_contacts(names, ps, change, good, band):
    """Require both anchor points to agree with the exposed shaft rails."""
    for i, j in combinations(range(len(ps)), 2):
        pair = names[i], names[j]
        if pair not in {("横", "横"), ("竖", "横"), ("横", "撇"), ("竖", "撇")}:
            continue
        a, b = ps[i], ps[j]
        if not good(a) or not good(b) or not a.intersects(b):
            continue
        cell = a.intersection(b)
        if pair == ("横", "横"):
            if not (
                1 < cell.area < 150
                and a.centroid.x < b.centroid.x
                and abs(a.bounds[2] - cell.bounds[2]) < 0.01
                and cell.bounds[0] - b.bounds[0] < 30
            ):
                continue
            bands = band(a, 0), band(b, 0)
            if not all(bands) or abs(bands[0][0] - bands[1][0]) > 10:
                continue
            for p, q, l in neck(a, b, 20, 55, 60):
                x, y, X, Y = l.bounds
                if (
                    abs(y - bands[0][0]) < 0.01
                    and abs(Y - bands[1][1]) < 0.01
                    and abs(X - a.bounds[2]) < 0.01
                    and abs(x - b.bounds[0]) < 0.01
                ):
                    change("同向横画沿两端凹角分离", [i, j], [p, q], min_delta=0.01)
                    break
        elif pair == ("竖", "横"):
            if not (
                i > 0
                and names[i - 1] == "撇"
                and j - i <= 3
                and b.bounds[0] < a.bounds[2]
                and b.bounds[0] > a.centroid.x
                and cell.area < 0.01
                and 20 < cell.length < 65
            ):
                continue
            rails, levels = band(a, 1), band(b, 0)
            if not rails or not levels:
                continue
            r = rails[1]
            lo, hi = levels
            if not (
                0 < a.bounds[3] - hi < 20
                and 0 < r - b.bounds[0] < 15
                and ps[i - 1].distance(Point(b.bounds[0], a.bounds[3])) < 0.01
            ):
                continue
            for p, q, l in neck(a, b, 18, 50, 65):
                x, y, X, Y = l.bounds
                if (
                    abs(x - r) < 0.01
                    and 3 < X - x < 25
                    and abs(y - lo) < 0.01
                    and abs(Y - hi) < 0.01
                    and l.distance(Point(x, y)) < 0.01
                    and p.area > a.area
                ):
                    change("撇下竖肩延续顶边", [i, j], [p, q], min_delta=0.01)
                    break
        elif (
            pair == ("横", "撇")
            and j == i + 2
            and names[i + 1] == "竖"
            and good(ps[i + 1])
        ):
            levels, rails = band(a, 0), band(ps[i + 1], 1)
            if not levels or not rails or cell.area > 0.01 or cell.length < 10:
                continue
            lo, hi = levels
            x = rails[0]
            if not (
                abs(b.bounds[2] - x) < 0.01
                and abs(b.bounds[3] - lo) < 0.01
                and 1 < lo - cell.bounds[1] < hi - lo
                and ps[i + 1].covers(box(x, lo, rails[1], hi))
            ):
                continue
            for p, q, l in neck(a, b, 10, 100, 65):
                if (
                    abs(l.bounds[0] - cell.bounds[0]) < 0.01
                    and abs(l.bounds[2] - x) < 0.01
                    and all(abs(y - lo) < 0.01 for _, y in l.coords)
                ):
                    change("横下撇头沿横画下缘平接", [i, j], [p, q], min_delta=0.01)
                    break
        elif (
            pair == ("竖", "撇")
            and i
            and names[i - 1] == "横"
            and good(ps[i - 1])
            and cell.area > 1
        ):
            bar = ps[i - 1]
            levels, rails = band(bar, 0), band(a, 1)
            if not levels or not rails:
                continue
            lo, hi = levels
            x, r = rails
            if not (
                abs(b.bounds[3] - lo) < 0.01
                and b.bounds[2] < r
                and b.bounds[0] < x - 100
                and b.bounds[1] < a.bounds[1] - 100
                and a.bounds[3] > hi + 50
                and abs(a.bounds[0] - x) < 0.01
            ):
                continue
            cross = box(x, lo, r, hi)
            if not bar.covers(cross):
                continue
            for p, q, l in neck(a, b, 8, 50, 100):
                u, v, U, V = l.bounds
                if (
                    abs(u - x) < 0.01
                    and U < r
                    and V < lo - 15
                    and V - v < 20
                    and abs(p.bounds[1] - v) < 0.01
                    and q.bounds[3] < lo - 10
                ):
                    change(
                        "竖脚与撇头分离并补全横竖交叉",
                        [i, j, i - 1],
                        [p.union(cross), q, bar],
                        min_delta=0.01,
                    )
                    break
