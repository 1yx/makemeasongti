"""Check through-crossings against the reentrant corners of the original ink.

Coordinates are font units, y upwards. Only the serialized outlines and the
font are used here. Neither the stroke classification nor the cut is an input.
"""

from collections import defaultdict
from itertools import product

from shapely.geometry import Polygon, box


def _mouths(ink):
    """Pair opposite corners where exposed vertical walls meet ledges."""
    corners = defaultdict(lambda: (set(), set()))
    shoulders = []
    for part in getattr(ink, "geoms", [ink]):
        if part.geom_type != "Polygon":
            continue
        for hole, ring in enumerate((part.exterior, *part.interiors)):
            points = list(ring.coords)[:-1]
            ink_left = ring.is_ccw != bool(hole)
            for i, (x, y) in enumerate(points):
                a, b = points[i - 1]
                u, v = points[(i + 1) % len(points)]
                if a != x and u != x:
                    continue
                turn = (x - a) * (v - y) - (y - b) * (u - x)
                if not turn or (turn > 0) == ink_left:
                    continue
                if a == x:
                    wall, arm, rise = b - y, u - x, v - y
                else:
                    wall, arm, rise = v - y, a - x, b - y
                if abs(wall) < 10 or abs(arm) < 3:
                    continue
                if rise == 0:
                    corners[y, wall > 0][arm > 0].add(x)
                elif wall > 0 and arm > 0 and rise > 0:
                    shoulders.append((x, y))

    for (y, upper), (left, right) in corners.items():
        for left_x, r in product(left, right):
            if left_x < r:
                yield upper, left_x, y, r, y
        if upper:
            # A serif can begin at the corner itself. Recover the exact
            # corner, even when both ends of the ledge are not quite level.
            for left_x, (r, h) in product(left, shoulders):
                if left_x < r and abs(h - y) < 0.03 * (r - left_x):
                    yield upper, left_x, y, r, h


def _sites(ink):
    mouths = list(_mouths(ink))
    for top, x, hi, X, end in mouths:
        if not top:
            continue
        for up, u, lo, U, _ in mouths:
            if up or min(hi, end) <= lo + 2:
                continue
            # A horizontal stroke is thinner than either exposed shaft.
            if max(hi, end) - lo >= min(X - x, U - u) or max(x, u) >= min(X, U):
                continue
            left_x, r = min(x, u), max(X, U)
            window = box(left_x - 2, lo, r + 2, min(hi, end))
            if ink.covers(window):
                yield window, [(x, hi), (X, end), (U, lo), (u, lo)]


def _owner(parts, first, second):
    # Both opposing arms must belong to one and the same final stroke.
    owners = [i for i, p in parts if p.covers(first) and p.covers(second)]
    return owners[0] if len(owners) == 1 else None


def crossing_risks(polys, ink):
    if ink is None or ink.is_empty or not ink.is_valid:
        return []
    parts = [(i, p) for i, p in enumerate(polys) if p.is_valid and not p.is_empty]
    hits = []
    for window, points in _sites(ink):
        (x, hi), (X, end), (U, lo), (u, _) = points
        top = max(hi, end)
        i = _owner(parts, box(x + 1, top + 1, X - 1, top + 8), box(u + 1, lo - 8, U - 1, lo - 1))
        left, _, right, ceiling = window.bounds
        j = _owner(
            parts,
            box(left, lo + 1, left + 1, ceiling - 1),
            box(right - 1, lo + 1, right, ceiling - 1),
        )
        if i is None or j is None or i == j:
            continue
        cell = Polygon(points)
        region = window.union(cell)
        if any(k not in (i, j) and p.intersection(region).area > 0.01 for k, p in parts):
            continue
        # The union hides steps. Even a correct intersection can hide
        # a notch beside a sloping side. Attribute defects separately.
        for stroke, other, expected, rule in (
            (i, j, cell, "交叉区竖段未直连原字四角"),
            (j, i, region, "交叉区横段未完整贯穿"),
        ):
            actual = polys[stroke].intersection(region)
            error = actual.symmetric_difference(expected).area
            if error > 0.01:
                hits.append(
                    dict(
                        rule=rule,
                        strokes=[stroke + 1],
                        neighbor=other + 1,
                        corners=points,
                        area=round(error, 4),
                    )
                )
    return hits
