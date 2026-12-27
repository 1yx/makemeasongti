"""Use horizontal rails and their branches as anchors during layout search."""

from collections import Counter, defaultdict
from itertools import combinations, pairwise
from math import dist

import numpy as np
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

from songti.cut.joins.joint_seam import solid


def upper_rails(ink):
    """Trace exposed horizontal rails to their lower returns and left contacts."""
    from songti.cut.regions.native_regions import arc, ring

    x, y, right, top = ink.bounds
    # Find horizontal spans exposed in the upper band. The two parallel
    # edges define a local unit h for each branch and contact search.
    for g in getattr(ink, "geoms", [ink]):
        if g.bounds[3] < top - 0.28 * (top - y):
            continue
        pts = ring(g)
        for i, a in enumerate(pts):
            b = pts[(i + 1) % len(pts)]
            span = b[0] - a[0]
            if b[1] != a[1] or span < 0.1 * (right - x) or a[1] < top - 0.28 * (top - y):
                continue
            for j in range(i + 1, i + len(pts)):
                c, end = pts[j % len(pts)], pts[(j + 1) % len(pts)]
                h = a[1] - c[1]
                if end[1] != c[1] or c[0] - end[0] < 0.6 * span or not 3 * h < span < 13 * h:
                    continue
                starts = [
                    q
                    for r in [g.exterior, *g.interiors]
                    for q in list(r.coords)[:-1]
                    if q[1] == c[1] and 0 < a[0] - q[0] < 1.6 * h
                ]
                if len(starts) != 1:
                    continue
                bar = Polygon(arc(pts, a, c) + starts)
                if solid(bar) and bar.difference(g).area < 0.001 and bar.bounds[3] - a[1] < 3 * h:
                    yield bar, h
                    break


def rail_branches(body, bar, thickness):
    """Isolate branches attached to a rail. Only join native inward corners.

    A lower component may still join several branches after the rail is
    removed. Trace the short outer arc on the branch side of each neck.
    """
    from songti.cut.regions.native_regions import arc, corners, ring

    x, level, right, _ = bar.bounds
    h = thickness
    contact = body.boundary.intersection(bar.boundary)
    if contact.length < 0.5 * h:
        return
    pts = ring(body)
    cs = [q for q in corners(pts) if x - 10 * h < q[0] < right and level - 9 * h < q[1] < level]

    def options():
        if solid(body):
            yield body
        for a, b in combinations(cs, 2):
            if dist(a, b) > 2.7 * h or not body.contains(LineString([a, b])):
                continue
            for u, v in ((a, b), (b, a)):
                path = arc(pts, u, v)
                if len(path) > 2:
                    yield Polygon(path)

    for p in options():
        if not solid(p):
            continue
        west, bottom, east, top = p.bounds
        if bottom < level - 9 * h or west < x - 10 * h or east > right or top - bottom < 2 * h:
            continue
        if p.boundary.intersection(contact).length <= 0.5 * h or p.difference(body).area > 0.001:
            continue
        # A falling arm straddles the left shoulder. A pendant mark
        # starts on the underside of the rail and stays below it.
        if (
            top > level + h
            and west < x
            and east < x + 5 * h
            and east - west < 11 * h
            and p.area < 36 * h * h
            and bottom < level
        ):
            yield "撇", p
        elif (
            top == level
            and west > x
            and east - west < 6 * h
            and level - bottom < 7 * h
            and p.area < 20 * h * h
        ):
            yield "点", p


def rail_partition(ink, names):
    """Group any number of side-by-side native rails by their geometric roles."""
    bars = sorted(upper_rails(ink), key=lambda item: item[0].bounds[0])
    if not bars or len(bars) != names.count("横"):
        return
    level = bars[0][0].bounds[1]
    if any(abs(bar.bounds[1] - level) > h for bar, h in bars):
        return
    if any(a.bounds[2] > b.bounds[0] for (a, _), (b, _) in pairwise(bars)):
        return
    residual = ink.difference(unary_union([bar for bar, _ in bars]))
    roles = defaultdict(list)
    for bar, h in bars:
        roles["横"].append(bar)
        options = defaultdict(list)
        for body in getattr(residual, "geoms", [residual]):
            for name, p in rail_branches(body, bar, h):
                options[name].append(p)
        for name, parts in options.items():
            # The first neck from the rail must be unambiguous.
            chosen = min(parts, key=lambda g: g.area)
            if any(chosen.difference(p).area > 0.001 for p in parts):
                return
            roles[name].append(chosen)
    if {n: len(v) for n, v in roles.items()} != dict(Counter(names)):
        return
    arranged = [roles[n].pop(0) for n in names]
    region = unary_union(arranged)
    rest = ink.difference(region)
    if (
        rest.is_empty
        or rest.bounds[3] >= level
        or region.bounds[3] != ink.bounds[3]
        or sum(p.area for p in arranged) - region.area > 0.001
    ):
        return
    return arranged


def trim_contact_guide(guide, part, remainder):
    """End a projected guide at the shared chord when it runs into another operand."""
    if len(guide) < 2 or not part.touches(remainder):
        return guide
    axis = LineString(guide)
    clipped = axis.intersection(part)
    if clipped.geom_type != "LineString" or clipped.is_empty or clipped.length < axis.length / 2:
        return guide
    seam = part.boundary.intersection(remainder.boundary)
    hit = axis.intersection(seam)
    if hit.geom_type != "Point" or hit.is_empty:
        return guide
    # Keep the original direction, including when the contact is at entry.
    for rev in (False, True):
        points = guide[::-1] if rev else guide
        if not remainder.contains(Point(points[-1])):
            continue
        for i, segment in enumerate(pairwise(points), 1):
            if LineString(segment).distance(hit) < 1e-6:
                result = np.vstack([points[:i], hit.coords[0]])
                return result[::-1].copy() if rev else result
    return guide


def prefer_anchored(original, candidate):
    """Preserve passes. For tied drafts prefer a proven non-overlapping seam."""
    from songti.cut.assignment_quality import review_rank

    if original[2]["passed"]:
        return False
    if candidate[2]["passed"]:
        return True
    before, after = review_rank(original), review_rank(candidate)
    if after > before or after[-1] > before[-1]:
        return False
    if after < before:
        return True
    slots = set(candidate[2]["anchored_slots"])
    parts = original[0][0]
    upper = unary_union([p for i, p in enumerate(parts, 1) if i in slots])
    lower = unary_union([p for i, p in enumerate(parts, 1) if i not in slots])
    return upper.intersection(lower).area > 0.001
