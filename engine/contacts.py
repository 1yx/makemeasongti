"""Find short contacts where a detached donor stroke touches a sweeping edge."""

from shapely.geometry import LineString, Point
from crossings import continuous_at
from ownership import cut, good


def stem_contact(ink, a, b, shapes, names):
    bridge = LineString([a, b])
    if (
        not 4 <= bridge.length <= 30
        or not ink.contains(bridge.centroid)
        or not ink.covers(bridge)
    ):
        return
    pieces = [
        g
        for g in cut(ink, a, b)
        if g.boundary.intersection(bridge).length >= bridge.length - 0.01
    ]
    if len(pieces) != 2:
        return
    # The upper edge continues smoothly through both endpoints. The lower
    # stroke has a flat sloped head and a long vertical side.
    for upper, lower in (pieces, pieces[::-1]):
        if not good(lower) or not all(continuous_at(upper.exterior, v) for v in (a, b)):
            continue
        _, bottom, _, top = lower.bounds
        if top - bottom < 130 or top - min(a[1], b[1]) > 35:
            continue
        pts = list(lower.simplify(0.05).exterior.coords)
        sides = list(zip(pts, pts[1:]))
        if not any(
            abs(x - u) < 1 and abs(y - v) > 70 and max(y, v) > top - 50
            for (x, y), (u, v) in sides
        ):
            continue
        if not any(
            50 < abs(x - u) < 140 and 3 < abs(y - v) < 22 and max(y, v) > top - 1
            for (x, y), (u, v) in sides
        ):
            continue
        hits = [
            i
            for i, g in enumerate(shapes)
            if lower.intersection(g).area > 0.03 * lower.area
        ]
        if len(hits) != 1 or names[hits[0]] not in ("竖", "撇", "竖撇", "竖钩"):
            continue
        j = hits[0]
        overlap = lower.intersection(shapes[j]).area
        if overlap < 0.80 * lower.area or overlap < 0.60 * shapes[j].area:
            continue
        if not any(
            i != j
            and names[i] in ("撇", "捺")
            and max(g.distance(Point(v)) for v in (a, b)) < 6
            for i, g in enumerate(shapes)
        ):
            continue
        return lower
