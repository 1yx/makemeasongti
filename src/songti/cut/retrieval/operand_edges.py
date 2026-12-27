"""Use exposed edges to disambiguate repeated bars and touching diagonals."""

from math import dist

from shapely.geometry import LineString
from shapely.ops import split, unary_union


def separate(poly, a, b, axis):
    pieces = split(poly, LineString([a, b])).geoms
    if len(pieces) != 2:
        raise ValueError("ambiguous edge")
    return sorted(pieces, key=lambda p: -p.centroid.coords[0][axis])


def stacked_bars(parts):
    # A vertical carries three horizontal arms and ends on the longer base.
    # Its last two arms can be mapped to the previous line by the template.
    ink = unary_union(parts)
    if ink.geom_type != "Polygon" or ink.interiors:
        return
    pts = list(ink.simplify(0.01).exterior.coords)
    rails = sorted(
        (
            sorted([a, b])
            for a, b in zip(pts, pts[1:])
            if abs(a[1] - b[1]) < 0.01 and abs(a[0] - b[0]) > 45
        ),
        key=lambda ab: (-ab[0][1], ab[0][0]),
    )
    if len(rails) != 10:
        return
    joins = [(rails[n][0], rails[n + 1][0]) for n in (0, 2, 4)]
    x = joins[0][1][0]
    if not (
        all(18 < a[1] - b[1] < 46 and abs(b[0] - x) < 0.01 and 0 <= a[0] - x < 18 for a, b in joins)
        and all(abs(a[0] - x) < 0.01 for a, b in joins[1:])
    ):
        return
    left, right = rails[6][1], rails[7][0]
    start, end = rails[8][1], rails[9][0]
    if not (
        abs(left[1] - right[1]) < 0.01
        and abs(start[1] - end[1]) < 0.01
        and abs(right[0] - x) < 0.01
        and 35 < x - left[0] < 100
        and 18 < left[1] - start[1] < 46
        and 35 < end[0] - start[0] < 120
    ):
        return
    result = [None] * 6
    try:
        for n, (a, b) in zip((0, 2, 3), joins):
            result[n], ink = separate(ink, a, b, 0)
        result[1], ink = separate(ink, left, right, 1)
        result[4], result[5] = separate(ink, start, end, 1)
    except ValueError:
        return
    return result


def water_contact(ti, dot):
    # A very short contact can fall below the minimum bridge length.
    # Find two *non-adjacent* boundary points, one on each side of the neck.
    if ti.geom_type != "Polygon" or dot.geom_type != "Polygon" or ti.interiors:
        return
    pts = list(ti.simplify(0.1).exterior.coords)[:-1]
    for i, a in enumerate(pts):
        for j in range(i + 3, min(i + len(pts) - 2, len(pts))):
            b = pts[j]
            if not 0.1 < dist(a, b) < 4 or min(a[1], b[1]) < dot.bounds[3]:
                continue
            if not ti.covers(LineString([a, b])):
                continue
            try:
                tip, body = separate(ti, a, b, 0)
            except ValueError:
                continue
            if not (
                0.1 < tip.area / ti.area < 0.45
                and tip.bounds[1] < a[1] - 80
                and tip.boundary.intersection(dot.boundary).length > 20
            ):
                continue
            joined = dot.union(tip)
            if joined.geom_type == "Polygon" and not joined.interiors:
                yield body, joined
