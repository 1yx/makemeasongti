"""Check movement through a tapered tip and the shoulder it touches.

All measurements are in the display frame. Test both sides of the
underlying font, including changes in width before and after the join.
"""

from shapely.geometry import Point

from songti.inspect.ink_joints import PX, cross_section, vector


def widths(part, path, ink, t, offsets, vertical=False):
    out = []
    for d in offsets:
        if not 0 <= t + d / PX <= path.length:
            return
        u = path.interpolate(t + d / PX)
        if not part.covers(u) or not ink.covers(u):
            return
        span = cross_section(part, u.x, u.y, vertical)
        if not span:
            return
        a, b = span
        center = u.x if vertical else u.y
        if not a < center < b:
            return
        edges = [Point(r, u.y) if vertical else Point(u.x, r) for r in span]
        in_font = [ink.boundary.distance(pt) * PX < 0.08 for pt in edges]
        out.append(((b - a) * PX, in_font))
    return out


def held_start(parts, lines, i, j, point, vertical, thickness):
    """A second straight frame edge meets the cap on the other side."""
    for k, (r, other) in enumerate(zip(parts, lines)):
        if k in (i, j) or r.distance(point) * PX > thickness:
            continue
        if parts[j].intersection(r).area * PX**2 > 0.12:
            continue
        t = other.project(point)
        u, v = vector(other, t, 8)
        if vertical:
            if u < 7.8 or abs(v) > 0.5:
                continue
        elif v > -7.8 or abs(u) > 0.5:
            continue
        joint = r.boundary.intersection(parts[j].boundary.buffer(0.2))
        if (
            joint.is_empty
            or joint.length * PX < 1.8
            or joint.distance(point) * PX > thickness
            or max(joint.bounds[2] - joint.bounds[0], joint.bounds[3] - joint.bounds[1]) * PX
            > thickness + 0.5
        ):
            continue
        if (joint.bounds[2] - joint.bounds[0]) * PX > 1:
            continue
        return dict(leg=k + 1, length=round(joint.length * PX, 2))


def crossing_start(alert, parts, lines, ink):
    """The open stem of a frame touches a sloping, continuous sweep.

    Do not truncate a perfectly legible rail to make a pair of centerlines
    intersect. Require the exposed long side of each pen to be present in
    the original and both far sides to reappear beyond the common region.
    """
    first, second = alert["strokes"]
    i, j = first - 1, second - 1
    p, q = parts[i], parts[j]
    a, b = lines[i], lines[j]
    tip = Point(b.coords[0])
    shared = p.intersection(q)
    if (
        shared.is_empty
        or shared.geom_type != "Polygon"
        or not a.disjoint(b)
        or min(a.length * PX, b.length * PX) < 18
        or tip.distance(shared) * PX > 1.25
        or a.distance(tip) * PX > 2
        or not tip.buffer(9 / PX).covers(shared)
    ):
        return
    t = a.project(shared.centroid)
    if min(t * PX, (a.length - t) * PX) < 5:
        return
    u, v = vector(b, 0, 13)
    vertical = v < -12.8 and abs(u) < 0.5
    if not vertical and not (u > 12.8 and abs(v) < 0.5):
        return
    left, right = (-6, 4) if vertical else (-6, 10)
    sample = widths(p, a, ink, t, range(left, right + 1, 2))
    if not sample:
        return
    series = [x for x, _ in sample]
    if (
        not all(all(pair[1]) for pair in (sample[0], sample[-1]))
        or min(series) < 1.3
        or max(series) > 6
        or series[0] - series[-1] < 0.8
        or series[0] - series[-1] > 3.6
        or any(y > x + 0.12 or x - y > 1.1 for x, y in zip(series, series[1:]))
    ):
        return
    # The upper flank is visible precisely over the lower edge concealed
    # by the new body. End spurs introduce a break in this open contour.
    if not all(ok[1] for x, ok in sample[:5]):
        return
    for d in range(left, right, 2):
        dx, dy = vector(a, t + d / PX, 2)
        if not (dx < -1.32 and -0.08 > dy > -1.6):
            return
    values = widths(q, b, ink, 0, [2, 4, 6, 8, 10, 12], vertical)
    if (
        not values
        or not all(ok[0] for x, ok in values)
        or not all(all(ok) for x, ok in values[-3:])
    ):
        return
    body = [x for x, _ in values]
    width = body[-1]
    if (
        (vertical and not 4 < width < 9)
        or (not vertical and not 1.6 < width < 4)
        or max(body) - min(body) > 0.55
        or max(body[-3:]) - min(body[-3:]) > 0.1
    ):
        return
    leg = held_start(parts, lines, i, j, tip, vertical, width)
    if not leg:
        return
    visibility = [
        r.boundary.intersection(ink.boundary.buffer(0.25)).length / r.length for r in (p, q)
    ]
    if min(visibility) < 0.70:
        return
    return dict(
        kind="撇锋与框肩的原墨对照",
        strokes=[first, second],
        support=leg,
        slant_px=[round(x, 2) for x in series],
        body_px=[round(x, 2) for x in body],
        exposed=[round(f, 3) for f in visibility],
    )
