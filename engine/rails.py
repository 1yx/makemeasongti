"""Restore crossing strips only where target ink and long parallel edges agree."""

from collections import defaultdict

import numpy as np
import shapely as sh
from shapely.ops import unary_union


def lineBand(poly, axis):
    pts = np.array(poly.exterior.coords)
    key = 1 - axis
    delta = np.diff(pts, axis=0)
    lengths = defaultdict(float)
    for p, (u, v) in zip(pts, delta[:, [axis, key]]):
        if abs(v) < 0.01 and abs(u) > 6:
            lengths[p[key]] += abs(u)
    if not lengths:
        return
    h = max(lengths, key=lengths.get)
    others = [
        t
        for t in lengths
        if (19 if axis == 0 else 35) < abs(t - h) < (46 if axis == 0 else 90)
    ]
    if not others:
        return
    lo, hi = sorted([h, max(others, key=lengths.get)])
    if lengths[lo] + lengths[hi] < 0.5 * (np.ptp(pts[:, axis])):
        return
    return lo, hi


def rail_span(poly, axis, band):
    """Both straight sides must have started, and neither may have ended."""
    pts = np.asarray(poly.exterior.coords)
    along = pts[:, axis]
    across = pts[:, 1 - axis]
    starts, ends = [], []
    for level in band:
        on = np.abs(across - level) < 0.01
        runs = on[:-1] & on[1:] & (np.abs(np.diff(along)) > 6)
        if not runs.any():
            return
        starts.append(min(along[:-1][runs].min(), along[1:][runs].min()))
        ends.append(max(along[:-1][runs].max(), along[1:][runs].max()))
    if max(starts) < min(ends):
        return max(starts), min(ends)


def strip(axis, span, low, high):
    start, end = span
    return sh.box(start, low, end, high) if axis == 0 else sh.box(low, start, high, end)


def crossing_fill(missing, neighbors, axis, span, band):
    """Share only a connected transverse passage, checked per neighbor.

    Clip locally so that a second arm of a fold, or a different stroke on
    the far side of the rail, cannot supply the missing continuation.
    """
    if missing.area <= 0.01:
        return sh.Polygon()
    lo, hi = band
    start, end = span
    pad = 0.01  # coordinate tolerance, not a margin at the stroke ends
    window = strip(axis, span, lo - pad, hi + pad)
    allowed, blocked = [], []
    for other in neighbors:
        if not other.intersects(missing):
            continue
        for piece in sh.get_parts(other.intersection(window)):
            if piece.area == 0:
                continue
            left, right = piece.bounds[axis::2]
            bottom, top = piece.bounds[1 - axis :: 2]
            through = (
                start < left and right < end and bottom <= lo - pad and top >= hi + pad
            )
            (allowed if through else blocked).append(piece)
    if not allowed:
        return sh.Polygon()
    fill = missing.intersection(unary_union(allowed))
    # A third stroke ending inside a real crossing still owns its own cap.
    return fill.difference(unary_union(blocked)) if blocked else fill


def straighten_bands(names, final, ink):
    for j, (name, poly) in enumerate(zip(names, final)):
        if name not in ("横", "竖") or poly.geom_type != "Polygon":
            continue
        a = int(name == "竖")
        band = lineBand(poly, a)
        if not band:
            continue
        low, high = band
        if poly.bounds[a + 2] - poly.bounds[a] < 165:
            continue
        span = rail_span(poly, a, band)
        if not span:
            continue
        core = strip(a, span, low, high)
        inside = ink.intersection(core)
        if inside.area < 0.98 * core.area:
            continue
        # Leave serifs and end caps untouched. Share crossing ink, trim spurs only when covered.
        neighbors = [q for m, q in enumerate(final) if m != j and q.intersects(core)]
        if not neighbors:
            continue
        fill = crossing_fill(inside.difference(poly), neighbors, a, span, band)
        trim = (
            strip(a, span, low - 40, high + 40)
            .difference(core)
            .intersection(unary_union(neighbors))
        )
        candidate = poly.difference(trim).union(fill)
        if (
            candidate.geom_type == "Polygon"
            and candidate.is_valid
            and len(candidate.interiors) <= len(poly.interiors)
            and abs(candidate.area - poly.area) < 0.18 * poly.area
            and candidate.symmetric_difference(poly).area > 0.01
        ):
            final[j] = candidate
    return final


def straighten(k, final, ink, guides):
    from transfer import seq

    return straighten_bands([s[0] for s in seq(k)], final, ink)
