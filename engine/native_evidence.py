"""Independent measurements on native edges for short arms and rare forms."""

from itertools import pairwise
from math import hypot

from shapely.geometry import LineString, box

from engine.corner_profile import exposed
from engine.width_transition import band


def cap(part, ink, lo, hi):
    """Separate the whole horizontal run from the projecting terminal."""
    pts = list(part.simplify(0.03).exterior.coords)
    rails = [
        sorted((a, b))
        for a, b in pairwise(pts)
        if abs(a[1] - hi) < 0.05 and abs(b[1] - hi) < 0.05 and abs(a[0] - b[0]) > 10
    ]
    if len(rails) != 1:
        return
    a, b = rails[0]
    peak = max((q for q in pts if q[0] >= b[0]), key=lambda p: p[1])
    tip = max(pts)
    height = peak[1] - hi
    width = hi - lo
    if not (
        20 < width < 40
        and 1.25 < height / width < 2.6
        and 0.5 < (peak[0] - b[0]) / height < 1.25
        and 0.8 < (tip[0] - peak[0]) / height < 1.8
        and lo < tip[1] < hi
    ):
        return
    # The descending side can be a shallow Bezier. Check the actual
    # shoulder, crest and return against the font, not the chord alone.
    roof = LineString([b, peak, tip])
    edge = part.boundary.intersection(box(b[0] + 0.1, lo - 1, tip[0] + 1, peak[1] + 1))
    if (
        not part.boundary.buffer(0.09 * width).covers(roof)
        or edge.difference(ink.boundary.buffer(0.2)).length > 1
    ):
        return
    if not part.covers(box(a[0] + 0.1, lo + 0.1, b[0], hi - 0.1)):
        return
    return a, b


def horizontal(part, ink, others):
    x, y, _X, Y = part.bounds
    pts = list(part.simplify(0.03).exterior.coords)
    levels = {
        a[1]
        for a, b in pairwise(pts)
        if abs(a[1] - b[1]) < 0.01 and 20 < a[1] - y < 40 and abs(a[0] - b[0]) > 10
    }
    if len(levels) != 1:
        return
    hi = levels.pop()
    arms = cap(part, ink, y, hi)
    if not arms:
        return
    a, b = arms
    x0 = min(u for u, v in pts if abs(v - y) < 0.05)
    if abs(a[0] - x0) >= hi - y or abs(min(x0, a[0]) - x) > 0.05:
        return
    seam = LineString([(x0, y), a])
    if not any(q.boundary.buffer(0.1).covers(seam) for q in others):
        return
    if part.convex_hull.area - part.area > 0.5 * (Y - hi) * (b[0] - x) + 5:
        return
    if exposed(part, ink) < 0.75:
        return
    return hi - y, b[0] - a[0]


def rare(name, form, part, ink):
    if form not in ("类似竖提", "垂竖提") and name != "横折折折":
        return
    fraction = exposed(part, ink)
    if fraction < 0.85:
        return
    xs = band(part, 1)
    if not xs:
        return
    l, r = xs
    w = r - l
    x, y, X, Y = part.bounds
    pts = list(part.simplify(2).exterior.coords)
    if name == "横折折折":
        # Two successive rightward steps with paired vertical rails.
        hs = sorted(
            (a[1], min(a[0], b[0]), max(a[0], b[0]))
            for a, b in pairwise(pts)
            if abs(a[1] - b[1]) < 2 and abs(a[0] - b[0]) > w * 1.4
        )
        vs = sorted(
            (a[0], min(a[1], b[1]), max(a[1], b[1]))
            for a, b in pairwise(pts)
            if abs(a[0] - b[0]) < 1 and abs(a[1] - b[1]) > w * 2
        )
        if len(hs) != 4 or len(vs) != 4 or fraction < 0.95:
            return
        for i in (0, 2):
            if not (
                0.32 * w < hs[i + 1][0] - hs[i][0] < 0.62 * w
                and 0.85 * w < vs[i + 1][0] - vs[i][0] < 1.15 * w
            ):
                return
        if not (
            hs[2][2] <= vs[1][0] + w < hs[0][2]
            and vs[0][1] > vs[2][1]
            and vs[0][2] > vs[2][2]
        ):
            return
    else:
        if not (
            45 < w < 90
            and 1.25 * w < X - r < 4.5 * w
            and 2 * w < Y - y < 12 * w
            and l - x < 0.85 * w
        ):
            return
        # Both edges of the rising arm must converge to a short tip.
        edges = []
        for a, b in pairwise(pts):
            a, b = sorted((a, b))
            if b[0] < X - 0.55 * w or b[0] - a[0] < w:
                continue
            slope = (b[1] - a[1]) / (b[0] - a[0])
            if 0.2 < slope < 1.2:
                edges.append((a, b, slope))
        if len(edges) != 2:
            return
        (a, b, u), (_c, d, v) = sorted(edges, key=lambda e: e[1][1], reverse=True)
        if not (
            abs(a[0] - r) < 0.15 * w
            and 0.65 * w < a[1] - y < 2.2 * w
            and u < v
            and 0.15 * w < hypot(b[0] - d[0], b[1] - d[1]) < 0.6 * w
        ):
            return
        if not part.buffer(0.1).covers(box(l, a[1] + 1, r, Y - 0.8 * w)):
            return
        if not all(
            abs(q[0] - l) < 1 or abs(q[0] - r) < 1
            for q in pts
            if max(b[1], d[1]) + 1 < q[1] < Y - w
        ):
            return
    return {"exposed": round(fraction, 4), "shaft": round(w, 2)}
