"""Recover whole crossing cells; preserve end contacts as separate strokes."""

from shapely.geometry import LineString, Polygon, box
from shapely.ops import snap
if __package__:
    from .crossings import continuous_at
    from .shape_guard import detours
else:
    from crossings import continuous_at
    from shape_guard import detours


def through(stroke, cell):
    # Removing a genuine crossing leaves ink on either side. A cap, serif
    # or T junction must not turn into a new extension of a stroke.
    rest = stroke.difference(cell)
    return sum(g.area > 350 for g in getattr(rest, "geoms", [rest])) >= 2


def complete(cell, p, q, good, *, check_edges=True):
    # A notch is reliable only when the missing side joins two continuations
    # of the same outline. Two complementary notches can be restored together.
    hull = cell.convex_hull.simplify(1e-7)
    if hull.area - cell.area < 1 or not 350 < hull.area < 12500:
        return
    corners = list(hull.simplify(0.01).exterior.coords)[:-1]
    if len(corners) != 4 or hull.difference(p.union(q)).area > 0.01:
        return
    # Rotated cuts may be a few ulps off the crossing stroke. Insert the
    # exact cell vertices before testing connectivity on each side.
    p, q = (snap(g, hull, 1e-7) for g in (p, q))
    if not p.is_valid or not q.is_valid:
        return
    if not through(p, hull) or not through(q, hull):
        return
    fixed = [g.union(hull) if hull.difference(g).area > 0.01 else g for g in (p, q)]
    if not all(good(g) for g in fixed):
        return
    return validate_cell(fixed, corners, check_edges=check_edges)


def validate_cell(fixed, corners, *, check_edges=True):
    # Each crossing edge belongs to exactly one stroke. At every corner
    # both strokes must extend smoothly beyond the cell.
    owners = []
    for a, b in zip(corners, corners[1:] + corners[:1]):
        edge = LineString([a, b])
        if not 14 < edge.length < 165:
            return
        who = [
            i
            for i, g in enumerate(fixed)
            if edge.difference(g.boundary.buffer(1e-6)).length < 0.01
        ]
        if len(who) != 1 or (
            check_edges and not all(continuous_at(g.exterior, a) for g in fixed)
        ):
            return
        owners.append(who[0])
    if owners in ([0, 1, 0, 1], [1, 0, 1, 0]):
        return fixed


def trim_spurs(ps, change, good, cut, uncertain):
    """Restore a covered spur and the opposite edge as one shared cell."""
    for i, p in enumerate(ps):
        if not good(p):
            continue
        for hit in detours(p):
            seam = LineString(hit["seam"])
            pieces = cut(p, *hit["seam"])
            if len(pieces) != 2:
                continue
            tab, body = sorted(pieces, key=lambda g: g.area)
            if tab.area < 180 or tab.area > 0.15 * p.area or not good(body):
                continue
            for j, q in enumerate(ps):
                if (
                    i == j
                    or not good(q)
                    or not tab.intersects(q)
                    or tab.difference(q).area > 0.01
                ):
                    continue
                # The partner may itself have a small notch at a cut endpoint.
                # Include both natural endpoints, even for a rising crossbar.
                cell = body.intersection(q).union(seam).convex_hull.simplify(0.01)
                corners = (
                    list(cell.exterior.coords)[:-1]
                    if cell.geom_type == "Polygon"
                    else []
                )
                if (
                    len(corners) != 4
                    or not 350 < cell.area < 12500
                    or cell.difference(body).area > 0.01
                    or cell.difference(q).area > 0.25 * cell.area
                    or not through(body, cell)
                    or not through(q, cell)
                ):
                    continue
                partner = q.union(cell)
                if not good(partner) or not validate_cell([body, partner], corners):
                    continue
                others = [
                    t
                    for t, g in enumerate(ps)
                    if t not in (i, j)
                    and g.intersects(cell)
                    and g.intersection(cell).area > cell.area * 0.20
                ]
                if others:
                    if uncertain is not None:
                        uncertain.append(
                            dict(
                                rule="交叉区存在多重归属",
                                strokes=[i + 1, j + 1] + [t + 1 for t in others],
                                area=round(cell.area),
                            )
                        )
                    break
                if change("消除交叉凸起并补全共享区", [i, j], [body, partner]):
                    break
            else:
                continue
            break


def inspect_overlap(names, ps, change, good, band, cut, uncertain=None):
    trim_spurs(ps, change, good, cut, uncertain)
    recover_tip(names, ps, change, good, band)
    trim_bar_contacts(names, ps, change, good, band)
    for i, p in enumerate(ps):
        for j in range(i + 1, len(ps)):
            p, q = ps[i], ps[j]
            if not p.intersects(q):
                continue
            shared = p.intersection(q)
            split = False
            if good(p) and good(q):
                if shared.area < 100:
                    continue
                cells = [
                    g
                    for g in getattr(shared, "geoms", [shared])
                    if g.geom_type == "Polygon"
                ]
            elif (p.geom_type == "MultiPolygon" and good(q)) or (
                q.geom_type == "MultiPolygon" and good(p)
            ):
                # Two disconnected limbs can terminate exactly on the opposite
                # sides of a second stroke. Restore the entire intervening cell.
                broken = p if p.geom_type == "MultiPolygon" else q
                if len(broken.geoms) != 2 or shared.area > 0.01 or shared.length < 30:
                    continue
                cells = [shared]
                split = True
            else:
                continue
            for cell in cells:
                pair = complete(cell, p, q, good)
                if not pair:
                    continue
                hull = cell.convex_hull
                others = [
                    t
                    for t, g in enumerate(ps)
                    if t not in (i, j)
                    and g.intersects(hull)
                    and g.intersection(hull).area > hull.area * 0.20
                ]
                if others or (not split and shared.length - cell.length > 10):
                    if uncertain is not None:
                        uncertain.append(
                            dict(
                                rule="交叉区存在多重归属",
                                strokes=[i + 1, j + 1] + [t + 1 for t in others],
                                area=round(hull.area),
                            )
                        )
                    break
                if change("贯穿两笔共享完整交叉区", [i, j], pair):
                    break

    # A falling stroke starting against both a horizontal and a stem
    # can inherit a diagonal triangular face from the crossing above.
    for i, name in enumerate(names):
        if name != "撇" or not good(ps[i]):
            continue
        p = ps[i]
        for j in range(i):
            if names[j] != "横" or not good(ps[j]):
                continue
            bar = ps[j]
            levels = band(bar, 0)
            if not levels:
                continue
            lo, hi = levels
            if abs(p.bounds[3] - hi) > 0.01 or p.bounds[1] > lo - 100:
                continue
            tip = p.intersection(bar)
            if not good(tip) or len(tip.simplify(0.01).exterior.coords) != 4:
                continue
            l, y, x, Y = tip.bounds
            if not (25 < x - l < 105 and abs(y - lo) < 0.01 and abs(Y - hi) < 0.01):
                continue
            triangle = Polygon([(l, lo), (x, hi), (x, lo)])
            if triangle.symmetric_difference(tip).area > 0.01:
                continue
            for t in range(j + 1, i):
                v = ps[t]
                if not names[t].startswith("竖") or not good(v):
                    continue
                stem = band(v, 1)
                if not stem or abs(stem[0] - x) > 0.01 or v.bounds[3] < hi + 55:
                    continue
                if box(x, lo, stem[1], hi).difference(bar.intersection(v)).area > 0.01:
                    continue
                if p.boundary.intersection(v.boundary).length < hi - lo + 20:
                    continue
                if change(
                    "撇起笔止于横竖交点下沿", [i, j, t], [p.difference(tip), bar, v]
                ):
                    break


def recover_tip(names, ps, change, good, band):
    """A small tip above a bar can be the start of a stroke below it."""
    for i, bar in enumerate(ps):
        if names[i] != "横" or not good(bar):
            continue
        levels = band(bar, 0)
        if not levels:
            continue
        lo, hi = levels
        points = list(bar.simplify(1e-6).exterior.coords)[:-1]
        for n, tip in enumerate(points):
            if not 2 < tip[1] - hi < 18:
                continue
            l, r = sorted((points[n - 1], points[(n + 1) % len(points)]))
            if (
                l[1] != hi
                or r[1] != hi
                or not (l[0] < tip[0] < r[0] and 6 < r[0] - l[0] < 32)
            ):
                continue
            if any(points[t % len(points)][1] != hi for t in (n - 2, n + 2)):
                continue
            for j, p in enumerate(ps):
                if names[j] != "捺" or not good(p) or abs(p.bounds[3] - lo) > 0.01:
                    continue
                seam = p.intersection(bar)
                if seam.geom_type != "LineString" or not 14 < seam.length < 48:
                    continue
                a, b = sorted((seam.coords[0], seam.coords[-1]))
                if not (
                    a[1] == b[1] == lo
                    and abs(l[0] - a[0]) < 10
                    and 0 < b[0] - r[0] < 22
                ):
                    continue
                cap = Polygon([a, l, tip, r, b])
                restored = p.union(cap)
                # The inner edge fans out from a narrow tip. Allow up to
                # 21 degrees there, keeping the outer edge test strict.
                if not (
                    good(restored)
                    and continuous_at(restored.exterior, a, min_chord=23.6)
                    and continuous_at(restored.exterior, b)
                ):
                    continue
                if any(
                    t not in (i, j) and q.intersection(cap).area > 0.01
                    for t, q in enumerate(ps)
                ):
                    continue
                if change(
                    "横画上缘尖角归还捺起笔",
                    [i, j],
                    [bar.difference(Polygon([l, tip, r])), restored],
                ):
                    break


def trim_bar_contacts(names, ps, change, good, band):
    """A complete horizontal rail terminates a T joint, never a crossing."""
    for i, name in enumerate(names):
        if name != "横" or not good(ps[i]):
            continue
        bar = ps[i]
        levels = band(bar, 0)
        if not levels:
            continue
        lo, hi = levels
        for j, other in enumerate(names):
            branch = ps[j]
            if other not in ("撇", "竖", "点") or not good(branch):
                continue
            x, y, X, Y = branch.bounds
            if not (lo <= y < hi < Y-25 or y+25 < lo < Y <= hi):
                continue
            cell = branch.intersection(bar)
            if not .01 < cell.area < .24 * branch.area:
                continue
            left, bottom, right, top = cell.bounds
            level = hi if y >= lo else lo
            if bottom < lo-.001 or top > hi+.001:
                continue
            # Both sides of the joint must extend along the same straight
            # edge. Do not trim against a serif or the end of a short bar.
            rail = LineString([(left-4, level), (right+4, level)])
            if not bar.boundary.buffer(.001).covers(rail):
                continue
            fixed = branch.difference(bar)
            if not good(fixed) or len(fixed.interiors) != len(branch.interiors):
                continue
            if abs(fixed.bounds[1 if y >= lo else 3]-level) > .001:
                continue
            if fixed.boundary.intersection(rail).length < 8:
                continue
            change("横画接触端去重", [j, i], [fixed, bar], min_delta=.01)
