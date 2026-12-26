"""Repartition a contact using the two inward corners of the original ink."""

from itertools import combinations
from math import hypot

from shapely.geometry import LineString, Point
from shapely.geometry.polygon import orient
from shapely.ops import linemerge, split


def solid(g):
    return g.geom_type == "Polygon" and not g.is_empty and g.is_valid and not g.interiors


def frame_bridge(stem, fold):
    """A diagonal into the top face stole the stem's straight serif."""
    if not solid(stem) or not solid(fold):
        return None
    seam = stem.boundary.intersection(fold.boundary)
    if seam.geom_type == "MultiLineString":
        seam = linemerge(seam)
    if seam.geom_type != "LineString" or seam.is_empty or len(seam.simplify(0.01).coords) != 2:
        return None
    top, foot = sorted([seam.coords[0], seam.coords[-1]], key=lambda p: -p[1])
    x, y = foot
    if not (
        x - 90 < top[0] < x - 20
        and 36 < top[1] - y < 95
        and abs(stem.bounds[3] - top[1]) < 0.01
        and abs(stem.bounds[2] - x) < 0.01
    ):
        return None
    if not stem.boundary.buffer(0.01).covers(LineString([foot, (x, y - 40)])):
        return None
    edge = fold.boundary.buffer(0.01)
    if not edge.covers(LineString([foot, (x + 30, y)])):
        return None
    for tip in fold.exterior.coords:
        if (
            0 <= tip[0] - x <= 16
            and 18 < tip[1] - y < 46
            and 8 < top[1] - tip[1] < 45
            and edge.covers(LineString([top, tip, (tip[0] + 30, tip[1])]))
        ):
            return LineString([tip, foot])
    return None


def bridges(a, b, merged):
    shared = a.boundary.intersection(b.boundary)
    if not 10 < shared.length < 165:
        return
    # Do not convert a true crossing into an exclusive joint.
    if a.intersection(b).area > 0.01:
        # A copied horizontal entry has one straight common rail.
        if shared.bounds[3] - shared.bounds[1] > 0.01 and not any(
            part.geom_type == "LineString"
            and part.bounds[3] - part.bounds[1] < 0.01
            and part.length >= 0.75 * shared.length
            for part in getattr(shared, "geoms", ())
        ):
            return
        if not solid(a.difference(b)) or not solid(b.difference(a)):
            return
    pts = list(orient(merged, 1).exterior.coords)[:-1]
    corners = []
    for i, p in enumerate(pts):
        u, v = pts[i - 1], pts[(i + 1) % len(pts)]
        x, y = p[0] - u[0], p[1] - u[1]
        X, Y = v[0] - p[0], v[1] - p[1]
        if (
            x * Y - y * X < 0
            and x * X + y * Y < 0.965 * hypot(x, y) * hypot(X, Y)
            and shared.distance(Point(p)) < 110
        ):
            corners.append(p)
    for p, q in combinations(corners, 2):
        line = LineString([p, q])
        if 1 < line.length < min(105, shared.length) and merged.contains(line):
            yield line


def candidates(a, b, frame=None):
    if not solid(a) or not solid(b) or not a.intersects(b):
        return
    merged = a.union(b)
    if not solid(merged):
        return
    for line in [frame] if frame is not None else bridges(a, b, merged):
        pieces = split(merged, line).geoms
        if len(pieces) != 2 or not all(map(solid, pieces)):
            continue
        left, right = sorted(pieces, key=lambda p: -p.intersection(a).area)
        diff = [p.symmetric_difference(q) for p, q in ((left, a), (right, b))]
        if not all(0.01 < d.area < 0.22 * p.area for d, p in zip(diff, (a, b))):
            continue
        if not all(line.buffer(125).covers(d) for d in diff):
            continue
        if merged.symmetric_difference(left.union(right)).area < 0.001:
            yield left, right, line
