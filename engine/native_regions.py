"""Reconstruct arms from exposed contact corners in an isolated ink region."""

from itertools import combinations
from math import atan2, dist

from shapely.geometry import Polygon
from shapely.geometry.polygon import orient
from shapely.ops import unary_union


def ring(p):
    return list(orient(p, -1).exterior.coords)[:-1]


def corners(points):
    return [
        b
        for a, b, c in zip(points[-1:] + points[:-1], points, points[1:] + points[:1])
        if atan2(
            (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]),
            (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]),
        )
        > 0.1
    ]


def arc(points, a, b):
    i, j = points.index(a), points.index(b)
    return points[i : j + 1] if i <= j else points[i:] + points[: j + 1]


def crossing(p):
    """Opposite arms at a rectangular junction share the whole intersection."""
    pts = ring(p)
    cs = corners(pts)
    for a, c in combinations(sorted(cs), 2):
        w, h = c[0] - a[0], c[1] - a[1]
        if not 0 < h < w < 4 * h:
            continue
        b, d = (a[0], c[1]), (c[0], a[1])
        if b not in cs or d not in cs:
            continue
        vertical = Polygon(arc(pts, b, c) + arc(pts, d, a))
        horizontal = Polygon(arc(pts, a, b) + arc(pts, c, d))
        if (
            vertical.is_valid
            and horizontal.is_valid
            and abs(vertical.intersection(horizontal).area - w * h) < 0.001
        ):
            return vertical, horizontal


def diagonal_crossing(p):
    """A sloping crossed pair below a horizontal, with a closed counter above."""
    if len(p.interiors) != 1:
        return
    pts = ring(p)
    hole = list(orient(p, -1).interiors[0].coords)[:-1]
    top = max(y for x, y in hole)
    bottom = min(hole, key=lambda a: a[1])
    left = min(hole)
    start = min(a for a in hole if a[1] == top)
    cs = corners(pts)
    under = [a for a in cs if a[1] < bottom[1]]
    if len(under) != 3 or start == left:
        return
    west, south, east = sorted(under)
    if not (west[0] < bottom[0] < east[0] and south[1] < min(west[1], east[1])):
        return
    a = min(cs, key=lambda v: dist(start, v))
    e = min(cs, key=lambda v: dist(left, v))
    if not e[1] < left[1] < top < a[1]:
        return
    return (
        Polygon(arc(pts, e, a) + arc(hole, start, left)),
        Polygon(arc(pts, a, east) + arc(pts, south, west) + arc(hole, bottom, start)),
        Polygon(arc(pts, west, e) + arc(hole, left, bottom) + arc(pts, east, south)),
    )


def hook_branches(ink, names):
    """Follow a straight hook shaft, clipping side contacts at its two rails."""
    if (
        any(names.count(n) > 1 for n in set(names) - {"平点"})
        or names.count("平点") > 2
    ):
        return
    parts = list(ink.geoms)
    main = max(parts, key=lambda g: g.bounds[3] - g.bounds[1])
    parts.remove(main)
    found = {}
    if "横" in names:
        pair = crossing(main)
        if not pair:
            return
        main, found["横"] = pair
    pts = ring(main)
    cs = corners(pts)
    # The two exposed shoulders on the right border the descending arm.
    verticals = [(a, b) for a, b in zip(pts, pts[1:] + pts[:1]) if a[0] == b[0]]
    if not verticals:
        return
    spans = {}
    for a, b in verticals:
        spans[a[0]] = spans.get(a[0], 0) + dist(a, b)
    if len(spans) < 2:
        return
    x, right = sorted(sorted(spans, key=spans.get, reverse=True)[:2])
    contacts = sorted(a for a in cs if a[0] == right)
    if len(contacts) != 3:
        return
    lo, hi = contacts[:2]
    branch = Polygon(arc(pts, hi, lo))
    shaft = Polygon(arc(pts, lo, hi))
    if (
        not branch.is_valid
        or not shaft.is_valid
        or branch.intersection(shaft).area > 0.001
    ):
        return
    joints = [a for a in corners(ring(branch)) if a[0] > right and a[1] < lo[1]]
    pairs = [
        (a, b)
        for a, b in combinations(sorted(joints), 2)
        if a[1] > b[1] and dist(a, b) < right - x
    ]
    if len(pairs) != 1:
        return
    a, b = pairs[0]
    found["平撇"] = Polygon(arc(ring(branch), a, b))
    fall = Polygon(arc(ring(branch), b, a))
    if "提" in names:
        contacts = [a for a in corners(ring(shaft)) if a[0] == x]
        if len(contacts) != 2:
            return
        lo, hi = sorted(contacts)
        found["提"] = Polygon(arc(ring(shaft), lo, hi))
        shaft = Polygon(arc(ring(shaft), hi, lo))
    found["竖钩"] = shaft
    for part in parts:
        if part.bounds[2] < x:
            found["横撇" if "横撇" in names else "平点"] = part
        elif part.bounds[0] > right:
            found["点"] = part
    remaining = [
        i
        for i, name in enumerate(names)
        if name not in found or (name == "平点" and i > names.index("平撇"))
    ]
    if len(remaining) != 1 or names[remaining[0]] not in ("捺", "平点"):
        return
    return [
        fall if i == remaining[0] else found.get(name) for i, name in enumerate(names)
    ]


def restore(names, ink):
    proposal = None
    if ink.geom_type == "Polygon":
        if names == ["撇", "横折弯钩"]:
            proposal = crossing(ink)
        elif names == ["撇", "横撇", "捺"]:
            proposal = diagonal_crossing(ink)
    elif "竖钩" in names and "平撇" in names:
        proposal = hook_branches(ink, names)
    if (
        proposal
        and all(p is not None and p.is_valid and p.area > 0 for p in proposal)
        and unary_union(proposal).symmetric_difference(ink).area < 0.001
    ):
        return proposal


def diagonal_axis(poly, name):
    """Read single-valued vertical sections along a rising diagonal."""
    from shapely.geometry import LineString

    x, y, X, Y = poly.bounds
    points = []
    for i in range(1, 50):
        t = x + (X - x) * i / 50
        section = poly.intersection(LineString([(t, y - 1), (t, Y + 1)]))
        if section.geom_type != "LineString" or section.is_empty:
            raise ValueError("ambiguous diagonal")
        points.append(section.centroid.coords[0])
    return points[::-1] if name == "撇" else points
