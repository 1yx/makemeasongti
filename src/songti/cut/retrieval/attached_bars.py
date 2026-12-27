"""Recover terminal contacts of a single stem with stacked crossbars."""

from collections import defaultdict
from itertools import combinations
from math import dist

from shapely.geometry import LineString, Polygon
from shapely.geometry.polygon import orient
from shapely.ops import split, unary_union


def reconstruct(region, names):
    # Opposite exposed rails must agree on every gap between adjacent bars.
    gaps = defaultdict(list)
    coords = list(region.exterior.coords)
    for (x, y), (u, v) in zip(coords, coords[1:]):
        if x == u and abs(v - y) > 30:
            gaps[x].append((min(y, v), max(y, v)))
    rails = sorted(x for x, runs in gaps.items() if len(runs) == len(names) - 2)
    if len(rails) != 2:
        return
    left, right = rails
    if not 30 < right - left < 100:
        return
    a, b = [sorted(gaps[x]) for x in rails]
    if any(min(t, v) - max(y, u) < 25 for (y, t), (u, v) in zip(a, b)):
        return
    stem = Polygon([(left, a[0][0]), (right, b[0][0]), (right, b[-1][1]), (left, a[-1][1])])
    if not region.covers(stem):
        return
    # Restore the entire shared cell at each interior crossing only.
    cells = [
        Polygon([(left, a[i][1]), (right, b[i][1]), (right, b[i + 1][0]), (left, a[i + 1][0])])
        for i in range(len(a) - 1)
    ]
    if any(not c.is_valid or c.area < 10 * (right - left) for c in cells):
        return
    bars = unary_union([region.difference(stem), *cells])
    bars = sorted(getattr(bars, "geoms", [bars]), key=lambda p: -p.centroid.y)
    if len(bars) != len(names) - 1 or any(
        p.interiors or p.bounds[0] >= left or p.bounds[2] <= right for p in bars
    ):
        return
    bars.insert(names.index("竖"), stem)
    return bars


def attached(ink, names):
    if (
        len(names) < 3
        or names.count("竖") != 1
        or any(n != "横" for n in names if n != "竖" and n != "提")
        or "提" in names[:-1]
    ):
        return
    x, _, r, _ = ink.bounds
    for poly in getattr(ink, "geoms", [ink]):
        if poly.bounds[0] > x + 0.15 * (r - x) or poly.bounds[2] < x + 0.65 * (r - x):
            continue
        pts = list(orient(poly, 1).exterior.coords)[:-1]
        corners = []
        for i, p in enumerate(pts):
            if not x + 0.2 * (r - x) < p[0] < x + 0.75 * (r - x):
                continue
            u, v = pts[i - 1], pts[(i + 1) % len(pts)]
            turn = (p[0] - u[0]) * (v[1] - p[1]) - (p[1] - u[1]) * (v[0] - p[0])
            if turn < -0.2 * dist(p, u) * dist(p, v):
                corners.append(p)
        for a, b in combinations(corners, 2):
            if not 3 < dist(a, b) < 55:
                continue
            seam = LineString([a, b])
            if not poly.contains(seam):
                continue
            pieces = split(poly, seam).geoms
            if len(pieces) != 2:
                continue
            region, other = sorted(pieces, key=lambda p: p.centroid.x)
            if region.interiors or other.bounds[0] < region.bounds[2] - 0.25 * (r - x):
                continue
            parts = reconstruct(region, names)
            if not parts:
                continue
            ends = [i for i, p in enumerate(parts) if p.boundary.covers(seam)]
            if len(ends) != 1 or names[ends[0]] != "横":
                continue
            p = parts[ends[0]]
            if p.bounds[2] - seam.bounds[0] < 0.15 * (p.bounds[2] - p.bounds[0]):
                yield region, parts, ends[0]
