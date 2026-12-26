"""Display-scale, independent ink coverage of a submitted center line.

The medial core of an unseen limb is still full-width ink many pixels from
the sweep. A triangular serif narrows towards its tip. Use the two distance
fields (to the pen path and out of the outline) to locate unvisited cores.
The geometry of the candidate, not a template, sets the repeatable window.
"""

import math

import cv2
import numpy as np

cv2.setNumThreads(1)
S = 4
UNIT = S * 100 / 1024


def fields(poly, line):
    if poly.geom_type != "Polygon" or poly.is_empty:
        return
    a, b, c, d = poly.bounds
    offset = np.array([a, b]) * UNIT - 3
    canvas = np.zeros((math.ceil((d - b) * UNIT) + 7, math.ceil((c - a) * UNIT) + 7), np.uint8)

    def grid(points):
        return np.rint(np.asarray(points) * UNIT - offset).astype(np.int32)

    outline = grid(poly.exterior.coords)
    cv2.fillPoly(canvas, [outline] + [grid(r.coords) for r in poly.interiors], 1)
    inside = cv2.distanceTransform(canvas, cv2.DIST_L2, 5) / S
    trace = np.ones_like(canvas)
    cv2.polylines(trace, [grid(line)], False, 0, 1)
    distance = cv2.distanceTransform(trace, cv2.DIST_L2, 5) / S
    return inside, distance, offset


def samples(line, radius):
    a = np.asarray(line[0])
    for point in line[1:]:
        v = np.asarray(point) - a
        n = np.linalg.norm(v)
        if n >= radius:
            return a + v * radius / n
        radius -= n
        a = np.asarray(point)
    return a


def initial_core(poly, line):
    """Look for a missing initial leg rising above the first drawn segment."""
    if poly.geom_type != "Polygon" or len(line) < 2:
        return
    origin = np.asarray(line[0]) * UNIT
    entry = (samples(line, 4 * S / UNIT) * UNIT - origin) / S
    if entry[0] < 1.6 or entry[1] > 2.4 or poly.bounds[3] * UNIT - origin[1] < S * 4:
        return
    inside, distance, off = fields(poly, line)
    # Consider substantial interior ink near the entry, above the first
    # drawn section. Exclude the distant serif at a right-hand bend.
    v, u = np.where((inside >= 1.5) & (distance >= 3.35))
    if not len(v):
        return
    x, y = (u + off[0] - origin[0]) / S, (v + off[1] - origin[1]) / S
    good = (y > 3.2) & (x >= -6) & (x <= 11.5)
    if not good.any():
        return
    hits = np.zeros_like(inside, dtype=np.uint8)
    hits[v[good], u[good]] = 1
    n, labels, stats, centers = cv2.connectedComponentsWithStats(hits, 8)
    region = 1 + np.argmax(stats[1:, cv2.CC_STAT_AREA])
    start_x, start_y, w, h, area = stats[region]
    rows, cols = np.where(labels == region)
    centers_xy = (np.asarray(centers[region]) + off) / UNIT
    return dict(
        at=[round(float(v), 1) for v in centers_xy],
        area=round(float(area) / S**2, 2),
        height=float(h) / S,
        width=float(w) / S,
        above=round(float((start_y + h - 1 + off[1] - origin[1]) / S), 2),
        reach=round(float(distance[rows, cols].max()), 2),
        radius=round(float(inside[rows, cols].max()), 2),
    )


def inspect_turns(polys, lines, code):
    for i, (p, m, c) in enumerate(zip(polys, lines, code, strict=True), 1):
        if c != "5":
            continue
        hit = initial_core(p, m)
        if hit:
            yield i, hit


def fold_warnings(polys, lines, code):
    """A multi-pixel interior island above a transverse start is a real branch."""
    for i, hit in inspect_turns(polys, lines, code):
        if hit["height"] >= 2 and hit["area"] >= 4 and hit["reach"] > 5:
            yield dict(kind="起笔未扫过实心笔段", strokes=[i], geometry=hit)


def exposed_tip(poly, line, ink):
    """Separate a projecting serif from a missing leg.

    Check both distance fields over solid ink. The outermost point must
    exist in the original undivided outline. A large unvisited interior
    remains a warning even if the two endpoints lie on the boundary.
    """
    from shapely.geometry import LineString, Point

    if poly.geom_type != "Polygon" or len(line) < 2:
        return
    coords = np.asarray(poly.exterior.coords)
    path = LineString(line)
    a, b, c, d = path.bounds
    x, y = coords.T
    missing = np.maximum.reduce([a - x, b - y, x - c, y - d])
    pt = Point(coords[np.argmax(missing)])
    if ink.boundary.distance(pt) > 0.25:
        return
    inside, distance, _ = fields(poly, line)
    solid = inside >= 1.6
    if not solid.any():
        return
    missed = float(np.sum((distance > 5) & solid)) / S**2
    peak = float(np.max(distance[solid]))
    upper = float((distance[inside >= 2.25]).max(initial=0))
    if missed > 1.5 or peak >= 6 or upper >= 5.25:
        return
    # The visible cap is tapered. Far from the medial sweep the pen
    # must meet the original ink on both sides, without a detached core.
    if min(path.length * UNIT / S, poly.area * (UNIT / S) ** 2) < 3:
        return
    return dict(
        extreme=[round(pt.x, 2), round(pt.y, 2)],
        peak=round(peak, 2),
        thick=round(upper, 2),
        unswept_area=round(missed, 3),
    )


def cross_once(lines, i, j):
    """A single oblique traversal with diverging ends is not co-tracing."""
    from shapely.geometry import LineString

    a, b = (LineString(lines[n - 1]) for n in (i, j))
    meet = a.intersection(b)
    if meet.is_empty or meet.geom_type != "Point":
        return
    along = []
    angles = []
    for curve, other in ((a, b), (b, a)):
        d = curve.project(meet)
        if min(d, curve.length - d) * UNIT / S < 2:
            return
        s = max(0, d - 24)
        t = min(d + 24, curve.length)
        angles.append(
            np.array(curve.interpolate(t).coords[0]) - np.array(curve.interpolate(s).coords[0])
        )
        near = curve.intersection(other.buffer(0.28 * S / UNIT)).length * UNIT / S
        along.append(round(float(near), 2))
    a, b = angles
    sine = abs(float(a[0] * b[1] - a[1] * b[0])) / max(
        1.0e-8, float(np.linalg.norm(a) * np.linalg.norm(b))
    )
    if max(along) <= 2.6 and sine >= 0.22:
        return dict(crossing=[round(meet.x, 2), round(meet.y, 2)], near=along, sine=round(sine, 3))
