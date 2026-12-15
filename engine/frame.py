"""Recover the three strokes of a detached 口 from the counter and outer contour."""

from shapely.geometry import LineString, Polygon, box
from shapely.ops import polygonize, unary_union


def detached_frame(ink):
    candidates = []
    for p in getattr(ink, "geoms", [ink]):
        if p.geom_type != "Polygon" or len(p.interiors) != 1:
            continue
        hole = Polygon(p.interiors[0])
        l, b, r, t = hole.bounds
        if min(r - l, t - b) < 50 or not hole.equals(box(l, b, r, t)):
            continue
        if not 33 < l - p.bounds[0] < 95 or not 34 < p.bounds[2] - r < 145:
            continue
        coords = list(p.exterior.coords)[:-1]
        bottom = [
            v
            for x, v in coords
            if abs(x - l) < 0.01 and 19 < b - v < 45 and (r, v) in coords
        ]
        top = [(x, y) for x, y in coords if abs(x - l) < 20 and 19 < y - t < 45]
        if len(bottom) != 1 or len(top) != 1:
            continue
        # Only accept unambiguous topology with two long stems below the bottom bar.
        y = bottom[0]
        lines = [
            LineString([(l, y), (l, b)]),
            LineString([(r, y), (r, b)]),
            LineString([(l, t), top[0]]),
        ]
        parts = [
            g
            for g in polygonize(unary_union([p.boundary, *lines]))
            if p.contains(g.representative_point())
        ]
        if len(parts) != 3:
            continue
        a, c, d = sorted(parts, key=lambda g: g.centroid.x)
        if (
            not c.equals(box(l, y, r, b))
            or a.bounds[2] > l + 21
            or d.bounds[3] < t
            or max(a.bounds[1], d.bounds[1]) >= y
        ):
            continue
        rest = ink.difference(p)
        if rest.is_empty or not (
            p.bounds[0] < rest.bounds[0] or p.bounds[3] > rest.bounds[3]
        ):
            continue
        candidates.append(([a, d, c], p, rest))
    return candidates[0] if len(candidates) == 1 else None
