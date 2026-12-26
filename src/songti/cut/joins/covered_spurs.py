"""Detect narrow backtracking edges before masking an overlapped stroke end."""

from math import hypot

import numpy as np
from shapely.geometry import LineString, Point, Polygon


def tips(poly, body, *, limit=32):
    """Find acute outward reversals outside the registered body, on original vertices."""
    pts = np.asarray(poly.exterior.coords)[:-1]
    before = np.roll(pts, 1, axis=0) - pts
    after = np.roll(pts, -1, axis=0) - pts
    a, b = (np.linalg.norm(v, axis=1) for v in (before, after))
    cross = after[:, 0] * before[:, 1] - after[:, 1] * before[:, 0]
    convex = cross > 0 if poly.exterior.is_ccw else cross < 0
    # Both rays point back along almost the same edge (opening under 15°).
    sharp = (before * after).sum(axis=1) > 0.966 * a * b
    for i in np.flatnonzero(convex & sharp & (np.minimum(a, b) >= 2) & (np.minimum(a, b) <= limit)):
        if not body.covers(Point(pts[i])):
            yield pts, i


def repairs(poly, body, neighbors):
    """Reconnect a folded-back cap only along a corroborated seam.

    Remove ink already supplied by a single neighbor. Never smooth a legal
    free tip or extend the stroke to make the edges meet.
    """
    for pts, i in tips(poly, body):
        # A tiny loop can have several corners. Prefer the complete shared
        # seam over shaving the tip one vertex at a time.
        for count in range(min(5, len(pts) - 3), 0, -1):
            for offset in range(count):
                chain = np.roll(pts, offset + 1 - i, axis=0)
                a, b = chain[0], chain[count + 1]
                span = hypot(*(a - b))
                if not 0.1 < span < 85:
                    continue
                chord = LineString([a, b])
                if body.intersects(chord):
                    continue
                proposed = Polygon(np.vstack([a, chain[count + 1 :]]))
                if not proposed.is_valid or not 0 < poly.area - proposed.area < 160:
                    continue
                if proposed.difference(poly).area > 1e-5:
                    continue
                excess = poly.difference(proposed)
                if excess.intersects(body):
                    continue
                for j, other in enumerate(neighbors):
                    if other is poly or other.is_empty or not other.is_valid:
                        continue
                    if excess.difference(other).area > 1e-5:
                        continue
                    # Anchor to the adjacent edge or restore a straight rail.
                    if not other.boundary.buffer(0.1).covers(chord):
                        if count > 1 or span > 0.25 * hypot(*(pts[i] - a)):
                            continue
                    yield proposed, j


def inset_seam(pie, stem):
    """Return a right-rail spur to the diagonal sharing its upper edge.

    The spike itself can hide the inset from the head classifier. Work on
    the unmasked pair and split the diagonal at the original rail endpoint.
    """
    for pts, i in tips(stem, Polygon()):
        tip = pts[i]
        if stem.bounds[3] - tip[1] > 125:
            continue
        for step in (1, -1):
            rail, foot, inset, cap = (pts[(i + s * step) % len(pts)] for s in (1, 2, -1, -2))
            if not (
                abs(rail[0] - foot[0]) < 0.01
                and rail[1] - foot[1] > 55
                and 1 < tip[0] - rail[0] < 32
                and 0 < tip[1] - rail[1] < 32
                and hypot(*(inset - rail)) < 4
                and cap[1] - rail[1] > 15
                and LineString([cap, rail]).distance(Point(inset)) < 0.01
            ):
                continue
            coords = list(pie.exterior.coords)
            for j, (a, b) in enumerate(zip(coords, coords[1:])):
                left, right = sorted([a, b])
                if (
                    hypot(*(tip - right)) > 0.001
                    or left[0] > rail[0] - 25
                    or left[1] >= rail[1]
                    or LineString([a, b]).distance(Point(inset)) > 0.001
                ):
                    continue
                fixed = Polygon(np.delete(pts, i, axis=0), stem.interiors)
                restored = Polygon(coords[: j + 1] + [rail] + coords[j + 1 :], pie.interiors)
                if (
                    fixed.is_valid
                    and restored.is_valid
                    and 0 < stem.area - fixed.area < 100
                    and fixed.difference(stem).area < 0.001
                    and pie.difference(restored).area < 0.001
                    and pie.union(stem).symmetric_difference(restored.union(fixed)).area < 0.001
                ):
                    return restored, fixed


def seam_slivers(parts, i):
    """Transfer a needle along a shared edge, never delete original ink."""
    poly = parts[i]
    for pts, j in tips(poly, Polygon()):
        a, tip, b = pts[j - 1], pts[j], pts[(j + 1) % len(pts)]
        base = hypot(*(a - b))
        if base > 2 or base * 12 > min(hypot(*(tip - a)), hypot(*(tip - b))):
            continue
        wedge = Polygon([a, tip, b])
        if not poly.covers(wedge):
            continue
        fixed = Polygon(np.delete(pts, j, axis=0))
        if not fixed.is_valid or fixed.area >= poly.area:
            continue
        for h, other in enumerate(parts):
            if h == i or not other.is_valid or not other.intersects(wedge):
                continue
            if other.boundary.intersection(wedge.boundary).length < 0.8 * max(
                hypot(*(tip - a)), hypot(*(tip - b))
            ):
                continue
            joined = other.union(wedge)
            if joined.geom_type == "Polygon" and joined.is_valid and not joined.interiors:
                yield fixed, joined, h


def shared_spike(parts, i):
    """Return a triangular spur only if both reconstructed edges continue."""
    poly = parts[i]
    if poly.geom_type != "Polygon" or poly.is_empty or not poly.is_valid or poly.interiors:
        return

    def aligned(u, v):
        return u @ v > 0.996 * hypot(*u) * hypot(*v)

    for pts, j in tips(poly, Polygon(), limit=float("inf")):
        a, tip, b = pts[j - 1], pts[j], pts[(j + 1) % len(pts)]
        chord = b - a
        if not (aligned(a - pts[j - 2], chord) and aligned(chord, pts[(j + 2) % len(pts)] - b)):
            continue
        wedge = Polygon([a, tip, b])
        if not 1 < wedge.area < 0.03 * poly.area or not poly.covers(wedge):
            continue
        fixed = Polygon(np.delete(pts, j, axis=0))
        if not fixed.is_valid or fixed.union(wedge).symmetric_difference(poly).area > 0.001:
            continue
        for h, other in enumerate(parts):
            if (
                h == i
                or other.geom_type != "Polygon"
                or not other.is_valid
                or not other.boundary.intersects(Point(tip))
                or other.intersection(poly).area > 0.001
            ):
                continue
            # One side is the old seam. The other must extend an existing
            # edge of the receiving stroke, beyond the tip in a straight line.
            for edge, base in ((a, b), (b, a)):
                if not other.boundary.covers(LineString([edge, tip])):
                    continue
                direction = (tip - base) / hypot(*(tip - base))
                if not other.boundary.buffer(0.05).covers(LineString([tip, tip + direction * 8])):
                    continue
                joined = other.union(wedge)
                if (
                    joined.geom_type == "Polygon"
                    and joined.is_valid
                    and not joined.interiors
                    and joined.boundary.covers(LineString([a, b]))
                ):
                    return fixed, joined, h
