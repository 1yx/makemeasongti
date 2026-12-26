"""Ink and line witnesses of intersections at the beginning of a new pen."""

from shapely.geometry import LineString, Point

from songti.inspect.ink_joints import PX, cross_section, vector


def open_band(p, ink, axis, t, vertical):
    u = axis.interpolate(t)
    band = cross_section(p, u.x, u.y, vertical)
    out = cross_section(ink, u.x, u.y, vertical)
    if not band or not out or max(abs(x - y) for x, y in zip(out, band)) * PX > 0.1:
        return
    return (band[1] - band[0]) * PX


def oblique_corner(alert, polys, paths, ink):
    """An uninterrupted diagonal touches the outside of a right-angle bend.

    Require the two inner runs of the corner to be fully visible in the
    font. An eaten wall or a diagonal projected past a cut fails this test.
    """
    if "at" not in alert:
        return
    first, second = alert["strokes"]
    i, j = first - 1, second - 1
    sweep, frame = paths[i], paths[j]
    p, q = polys[i], polys[j]
    focus = Point(alert["at"])
    t = sweep.project(focus)
    v = frame.project(focus)
    if (
        min(t, sweep.length - t, v, frame.length - v) * PX < 16
        or sweep.distance(focus) * PX > 1.5
        or frame.distance(focus) * PX > 5
        or not sweep.intersection(frame).is_empty
    ):
        return
    xd, yd = vector(frame, v, -9)
    xr, yr = vector(frame, v, 9)
    if not (xd < -7.5 and abs(yd) < 3 and abs(xr) < 3 and yr < -7.5):
        return
    cap = p.intersection(q)
    if (
        cap.is_empty
        or cap.distance(focus) * PX > 0.1
        or max(cap.distance(sweep), cap.distance(frame)) * PX > 2
        or not focus.buffer(9 / PX).covers(cap)
    ):
        return
    bands = []
    for d in (-15, -12, -9, 12, 15):
        width = open_band(q, ink, frame, v + d / PX, d > 0)
        if not width or (d < 0 and not 1.5 < width < 4) or (d > 0 and not 3 < width < 9):
            return
        bands.append(round(width, 2))
    for pair in (bands[:3], bands[3:]):
        if max(pair) - min(pair) > 0.2:
            return
    sample = [sweep.interpolate(t + d / PX) for d in (-16, -8, 0, 8, 16)]
    if any(not ink.covers(pt) or not p.covers(pt) for pt in sample):
        return
    arc = [((b.x - a.x) * PX, (b.y - a.y) * PX) for a, b in zip(sample, sample[1:])]
    if any(x < 5 or y > -1 or (x * x + y * y) < 50 for x, y in arc):
        return
    ratios = [r.boundary.intersection(ink.boundary.buffer(0.25)).length / r.length for r in (p, q)]
    if min(ratios) < 0.72:
        return
    return dict(
        kind="穿过完整横折外肩的捺",
        strokes=[first, second],
        open_width_px=bands,
        tangent_px=[[round(x, 2), round(y, 2)] for x, y in arc],
        visible=[round(r, 3) for r in ratios],
    )


def crossed_below(alert, polys, paths, ink):
    """Two paths start together, separate on paper, then truly cross."""
    if "at" not in alert:
        return
    from songti.inspect.passage import faces

    first, second = alert["strokes"]
    i, j = first - 1, second - 1
    p, q = polys[i], polys[j]
    a, b = paths[i], paths[j]
    contact = Point(alert["at"])
    if min(a.length, b.length) * PX < 35:
        return
    origins = [Point(r.coords[0]) for r in (a, b)]
    if (
        max(t.distance(contact) * PX for t in origins) > 2
        or origins[0].distance(origins[1]) * PX > 0.5
    ):
        return
    actual = a.intersection(b)
    if actual.is_empty or actual.geom_type != "Point" or actual.distance(contact) * PX < 15:
        return
    top = [v for v in faces(p.intersection(q)) if v.area * PX**2 >= 1]
    if len(top) != 2:
        return
    top.sort(key=contact.distance)
    if (
        top[0].distance(contact) * PX > 0.1
        or top[1].distance(actual) * PX > 0.1
        or min(top[1].distance(s) for s in origins) * PX < 10
    ):
        return
    ax, ay = vector(a, 0, 12)
    bx, by = vector(b, 0, 12)
    if ax < 11.6 or abs(ay) > 0.5 or bx < 6 or by > -6:
        return
    h = a.interpolate(11 / PX)
    second_point = b.interpolate(11 / PX)
    space = LineString([h, second_point]).difference(ink)
    if space.length * PX < 2.5 or not p.contains(h) or not q.contains(second_point):
        return
    slopes = []
    for r in (a, b):
        u = r.project(actual)
        if min(u, r.length - u) * PX < 9:
            return
        slopes.append(vector(r, u - 4 / PX, 8))
    if slopes[0][0] >= -3 or slopes[1][0] <= 3 or max(d[1] for d in slopes) >= -1:
        return
    return dict(
        kind="同起后分离并在下方交叉",
        strokes=[first, second],
        paper_gap_px=round(space.length * PX, 2),
        crossing=list(actual.coords[0]),
    )


def forked_drop(alert, polys, paths, ink):
    """Separate two long descending ends that diverge from one side.

    Inspect each flank against actual paper below the common ink. A
    duplicated or shortened stroke does not open a widening white gap.
    """
    if "at" not in alert:
        return
    first, second = alert["strokes"]
    i, j = first - 1, second - 1
    p, q = polys[i], polys[j]
    a, b = paths[i], paths[j]
    x, y = b.coords[0]
    tip = Point(x, y)
    t = a.project(tip)
    if (
        min(t, a.length - t, b.length) * PX < 25
        or tip.distance(a) * PX > 4
        or (a.coords[-1][0] - x) * PX > -8
        or (b.coords[-1][0] - x) * PX < -1
    ):
        return
    common = p.intersection(q)
    if common.distance(tip) * PX > 1.5 or (common.bounds[3] - y) * PX > 1.5:
        return
    gaps = []
    for d in (0, 6, 12, 18, 24):
        u = a.interpolate(t + d / PX)
        v = b.interpolate(d / PX)
        if abs(u.y - v.y) * PX > 2.5 or (u.y - y) * PX + d > 2:
            return
        gaps.append((v.x - u.x) * PX)
    if not (1 < gaps[0] < 4 and gaps[4] > 6 and all(y > x for x, y in zip(gaps, gaps[1:]))):
        return
    paper = []
    for d in (28, 31):
        u = a.interpolate(t + d / PX)
        v = b.interpolate(d / PX)
        if not p.contains(u) or not q.contains(v):
            return
        space = LineString([u, v]).difference(ink)
        if space.length * PX < 1:
            return
        paper.append(round(space.length * PX, 2))
    if paper[1] <= paper[0]:
        return
    if (
        min(r.boundary.intersection(ink.boundary.buffer(0.25)).length / r.length for r in (p, q))
        < 0.65
    ):
        return
    return dict(
        kind="两下行笔分别显露的内侧笔边",
        strokes=[first, second],
        gaps_px=[round(g, 2) for g in gaps],
        paper_px=paper,
    )


def rail_landing(alert, polys, paths, ink):
    """A fresh branch starts underneath a bar pierced by a continuous stem.

    A detour along either edge of the stem would be a real problem. Require
    that the two drawn paths diverge below a flat, independently delineated
    top edge. Check body width across the join, not the size of the overlap.
    """
    first, second = alert["strokes"]
    i, j = first - 1, second - 1
    wall, arm = paths[i], paths[j]
    p, q = polys[i], polys[j]
    x, y = arm.coords[0]
    tip = Point(x, y)
    t = wall.project(tip)
    if (
        min(t, wall.length - t) * PX < 10
        or arm.length * PX < 17
        or wall.distance(tip) * PX > 5
        or arm.distance(wall) < 0.1
    ):
        return
    # The upright has a continuous descending path before and after the bar.
    a, b = vector(wall, t - 9 / PX, 18)
    if abs(a) > 3 or b > -17.3:
        return
    corridor = []
    for d in (-6, -3, 0, 3, 6, 9):
        u = wall.interpolate(t + d / PX)
        span = cross_section(p, u.x, u.y, True)
        if not span or not span[0] < u.x < span[1]:
            return
        corridor.append((span[1] - span[0]) * PX)
    if min(corridor) < 3 or max(corridor) > 9 or max(corridor) - min(corridor) > 1.25:
        return
    before = wall.interpolate(t)
    # Either a sweep toward the lower left, or the descending start of
    # a bent pen to the right, has to leave the wall on its own side.
    side = 1 if x > before.x else -1
    u, v = vector(arm, 0, 9)
    if v > -6 or u * side < -0.6 or (side < 0 and u > -1.5):
        return
    far = Point(arm.coords[-1])
    if (far.x - x) * PX * side < 7 or (y - far.y) * PX < 12:
        return
    face = p.intersection(q)
    if (
        face.is_empty
        or face.distance(tip) * PX > 2.1
        or (face.bounds[3] - y) * PX > 1.0
        or (y - face.bounds[1]) * PX > 20
    ):
        return
    if alert.get("at") and Point(alert["at"]).distance(face) * PX > 0.2:
        return
    # A clean exposed part of the branching stroke, past its end of
    # contact with the wall, must coincide with the actual font edge.
    visible = q.boundary.intersection(ink.boundary.buffer(0.25)).length / q.length
    if visible < 0.60:
        return
    for k, (r, rail) in enumerate(zip(polys, paths)):
        if k in (i, j) or r.distance(tip) * PX > 0.7 or r.intersection(q).area * PX**2 > 0.2:
            continue
        n = rail.project(tip)
        if min(n, rail.length - n) * PX < 5:
            continue
        dx, dy = vector(rail, n - 5 / PX, 10)
        if dx < 9.8 or abs(dy) > 0.28:
            continue
        c = rail.interpolate(n)
        bounds = cross_section(r, c.x, c.y)
        if (
            not bounds
            or not 1.5 < (bounds[1] - bounds[0]) * PX < 4
            or abs(bounds[0] - y) * PX > 0.7
            or not wall.intersects(r)
        ):
            continue
        seam = q.boundary.intersection(r.boundary.buffer(0.20))
        if (
            seam.is_empty
            or seam.length * PX < 3.6
            or (seam.bounds[3] - seam.bounds[1]) * PX > 0.3
            or abs(seam.bounds[3] - bounds[0]) * PX > 0.3
            or seam.distance(tip) * PX > 0.7
        ):
            continue
        return dict(
            kind="穿横竖段下分出的笔头",
            strokes=[first, second, k + 1],
            stem_width_px=[round(w, 2) for w in corridor],
            start_px=round(seam.length * PX, 2),
            exposed=round(visible, 3),
            side=side,
            displacement_px=[round((far.x - x) * PX, 2), round((far.y - y) * PX, 2)],
        )
