"""Recover the two crossings of a falling fold and a horizontal hook."""

from shapely.geometry import LineString, Polygon, box
from shapely.geometry.polygon import orient


def double_crossing(fall, hook):
    ink = fall.union(hook)
    if ink.geom_type != "Polygon" or len(ink.interiors) != 1:
        return
    corners = list(ink.interiors[0].simplify(0.01).coords)[:-1]
    if len(corners) != 4:
        return
    lower, upper = sorted(corners, key=lambda p: p[1])[:2], sorted(corners, key=lambda p: p[1])[2:]
    bl, br = sorted(lower)
    tl, tr = sorted(upper)
    if not (
        abs(bl[1] - br[1]) < 0.01
        and abs(tl[1] - tr[1]) < 0.01
        and abs(tr[0] - br[0]) < 0.01
        and tr[0] - tl[0] > 50
        and tl[1] - bl[1] > 55
        and 0 < tl[0] - bl[0] < tl[1] - bl[1]
    ):
        return
    ring = list(orient(ink, -1).exterior.coords)[:-1]
    rails = [
        (a, b)
        for a, b in zip(ring, ring[1:] + ring[:1])
        if abs(a[1] - b[1]) < 0.01 and abs(a[0] - b[0]) > 28
    ]

    # Read the opposite shores of each gap from real horizontal edges.
    def unique(points):
        if len(points) != 1:
            raise ValueError
        return points[0]

    try:
        a = unique(
            [
                p
                for p, q in rails
                if abs(p[1] - tl[1]) < 0.01 and p[0] > q[0] and 32 < tl[0] - p[0] < 100
            ]
        )
        b = unique(
            [q for p, q in rails if 18 < q[1] - tl[1] < 46 and p[0] < q[0] and 0 < q[0] - a[0] < 30]
        )
        c = unique(
            [
                p
                for p, q in rails
                if abs(p[1] - b[1]) < 0.01 and q[0] > p[0] and 0 < p[0] - tl[0] < 30
            ]
        )
        g = unique(
            [
                p
                for p, q in rails
                if abs(p[1] - br[1]) < 0.01 and q[0] > p[0] and 32 < p[0] - br[0] < 100
            ]
        )
        h = unique([p for p in ring if abs(p[0] - g[0]) < 0.01 and 18 < g[1] - p[1] < 46])
        e = unique(
            [
                p
                for p, q in rails
                if abs(p[1] - h[1]) < 0.01 and p[0] > q[0] and abs(p[0] - br[0]) < 0.01
            ]
        )

        def arc(p, q):
            i, j = ring.index(p), ring.index(q)
            return ring[i : j + 1] if i < j else ring[i:] + ring[: j + 1]

        first = Polygon(arc(b, c) + [tl, bl] + arc(g, h) + arc(e, a))
        second = Polygon(arc(a, b) + arc(c, g) + arc(h, e) + [tr])
    except ValueError:
        return
    if not first.is_valid or not second.is_valid:
        return
    expected = Polygon([a, b, c, tl]).union(Polygon([br, g, h, e]))
    if (
        expected.is_valid
        and first.intersection(second).symmetric_difference(expected).area < 0.001
        and first.union(second).symmetric_difference(ink).area < 0.001
    ):
        return first, second


def notch_repairs(p, other, vertical):
    """The other stroke must account for all ink in a triangular notch."""
    pts = list(p.simplify(0.01).exterior.coords)[:-1]
    axis = int(vertical)
    normal = 1 - axis
    for i, tip in enumerate(pts):
        a, b = pts[i - 1], pts[(i + 1) % len(pts)]
        lo, hi = sorted((a[axis], b[axis]))
        rail = a[normal]
        if not (
            abs(b[normal] - rail) < 0.01
            and lo < tip[axis] < hi
            and 3 < abs(tip[normal] - rail) < 40
            and all(abs(q[normal] - rail) < 0.01 for q in (pts[i - 2], pts[(i + 2) % len(pts)]))
        ):
            continue
        wedge = Polygon([a, tip, b])
        if wedge.intersection(p).area > 0.001 or wedge.difference(other).area > 0.001:
            continue
        if vertical:
            # Both arms continue through the crossing. Keep both complete.
            if 18 < hi - lo < 46 and other.covers(
                LineString([(rail - 55, tip[1]), (rail + 55, tip[1])])
            ):
                yield p.union(wedge), other
        else:
            # A stem ending at a horizontal needs a single flat seat.
            if not (
                35 < hi - lo < 100
                and 0 < tip[1] - rail < 20
                and abs(other.bounds[3] - tip[1]) < 0.01
                and abs(other.bounds[0] - lo) < 0.01
                and abs(other.bounds[2] - hi) < 0.01
            ):
                continue
            if other.boundary.buffer(0.01).covers(LineString([a, tip, b])):
                yield p.union(wedge), other.difference(wedge)


def folded_crossing(fold, hook, levels):
    """Rejoin the exposed hook rails across a fold's horizontal arm."""
    if not levels:
        return
    low, high = levels
    x, y, r, t = hook.bounds
    if not y < low - 30 < high < t - 30:
        return
    upper = hook.intersection(box(x - 1, high, r + 1, t + 1)).buffer(0)
    lower = hook.intersection(box(x - 1, y - 1, r + 1, low)).buffer(0)

    def rail(piece, level, sign):
        if piece.geom_type != "Polygon" or piece.is_empty or piece.interiors:
            return

        def section(h):
            line = piece.intersection(LineString([(x - 1, h), (r + 1, h)]))
            if line.geom_type == "LineString" and 32 < line.length < 95:
                return line.bounds[0], line.bounds[2]

        ends = section(level)
        probe = section(level + sign * 16)
        if ends and probe and max(abs(a - b) for a, b in zip(ends, probe)) < 9:
            return ends

    top, bottom = rail(upper, high, 1), rail(lower, low, -1)
    if not top or not bottom or max(abs(a - b) for a, b in zip(top, bottom)) > 14:
        return
    left, u = top
    a, b = bottom
    cell = Polygon([(left, high), (u, high), (b, low), (a, low)])
    # Both arms must continue across the entire intersection. No extension
    # beyond existing ink, and no trimming a hook or a serif outside the band.
    frame = box(min(left, a) - 10, low, max(u, b) + 10, high)
    if (
        frame.difference(fold.union(hook)).area > 0.001
        or frame.intersection(fold).area < 0.45 * frame.area
    ):
        return
    old = hook.intersection(box(x - 1, low, r + 1, high))
    if (
        old.symmetric_difference(cell).area > 0.35 * cell.area
        or old.difference(cell.buffer(0.35 * (u - left))).area > 0.001
    ):
        return
    complete = fold.union(old).union(cell)
    fixed = upper.union(cell).union(lower)
    if (
        complete.geom_type == fixed.geom_type == "Polygon"
        and complete.is_valid
        and fixed.is_valid
        and complete.union(fixed).symmetric_difference(fold.union(hook)).area < 0.001
        and complete.symmetric_difference(fold).area + fixed.symmetric_difference(hook).area > 0.01
    ):
        return complete, fixed


def restore_crossed_rail(bar, cross):
    """Restore a notch only if the crossing stroke fills it and continues on both sides."""
    pts = list(bar.simplify(0.01).exterior.coords)[:-1]
    for i, (x, y) in enumerate(pts):
        a, b = sorted((pts[i - 1], pts[(i + 1) % len(pts)]))
        rail = a[1]
        if not (
            a[0] < x < b[0]
            and abs(b[1] - rail) < 0.01
            and y > rail
            and all(abs(t[1] - rail) < 0.01 for t in (pts[i - 2], pts[(i + 2) % len(pts)]))
        ):
            continue
        sides = bar.intersection(LineString([(x, rail - 1), (x, bar.bounds[3] + 1)]))
        if sides.geom_type != "LineString" or sides.is_empty:
            continue
        width = sides.bounds[3] - rail
        if not (
            0.08 * width < y - rail < 0.5 * width
            and b[0] - a[0] < 2 * width
            and cross.bounds[1] < rail - width
            and cross.bounds[3] > rail + 2 * width
        ):
            continue
        wedge = Polygon([a, (x, y), b])
        if (
            wedge.intersection(bar).area < 0.001
            and wedge.difference(cross).area < 0.001
            and cross.covers(LineString([(x, rail - 0.25 * width), (x, rail + 1.25 * width)]))
        ):
            yield bar.union(wedge)
