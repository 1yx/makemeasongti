"""Recover a change of shaft width hidden by a horizontal crossing."""

from collections import defaultdict

from shapely.geometry import LineString, Point, Polygon, box

from songti.cut.joins.contact_recut import neck


def sides(g):
    # Disconnected contacts cannot prove one continuous crossing band.
    if not isinstance(g, Polygon) or g.is_empty or not g.is_valid:
        return ()
    pts = list(g.simplify(1e-6).exterior.coords)
    return zip(pts, pts[1:])


def band(g, axis):
    # Axis 0 is horizontal. Demand two long parallel edges.
    counts = defaultdict(float)
    for u, v in sides(g):
        if u[1 - axis] == v[1 - axis]:
            counts[u[1 - axis]] += abs(u[axis] - v[axis])
    if not counts:
        return
    a = max(counts, key=counts.get)
    low, high = (18, 48) if axis == 0 else (34, 100)
    second = [v for v in counts if low < abs(a - v) < high and counts[v] > 35]
    if second:
        return sorted([a, max(second, key=counts.get)])


def horizontal_bands(g):
    """Candidate levels only. Check both local wings at the shaft in transition."""
    spans = defaultdict(float)
    for (x, y), (u, v) in sides(g):
        if y == v:
            spans[y] += abs(x - u)
    levels = sorted(y for y, span in spans.items() if span > 35)
    for i, low in enumerate(levels):
        for high in levels[i + 1 :]:
            if high - low >= 48:
                break
            if high - low > 18:
                yield low, high


def rising_shoulder(bar, right, low, high):
    """The upper edge may enter a serif exactly at a straight shaft wall."""
    for a, b in sides(bar):
        (x, y), (u, v) = sorted((a, b))
        if (
            abs(x - right) < 0.01
            and 0 <= y - high < 0.05 * (high - low)
            and u > x + 6
            and v > y + 3
        ):
            return True
    return False


def transition(bar, stem, levels, *, allow_equal=False):
    if not levels:
        return
    low, high = levels
    if not (18 < high - low < 48 and stem.bounds[1] < low - 38 and stem.bounds[3] > high + 38):
        return

    def band_at(y):
        left_side, _, r, _ = stem.bounds
        section = stem.intersection(LineString([(left_side - 1, y), (r + 1, y)]))
        if section.geom_type == "LineString" and 32 < section.length < 90:
            return (section.bounds[0], section.bounds[2])

    # Both banks must be independently observable straight rails.
    top, bottom = band_at(high + 1), band_at(low - 1)
    if not top or not bottom:
        return
    for start, d, face in [(high, 1, top), (low, -1, bottom)]:
        for dist in (12, 36):
            pair = band_at(start + d * dist)
            if not pair or max(abs(x - y) for x, y in zip(face, pair)) > 0.05:
                return
    x, X = top
    u, U = bottom
    w = X - x
    delta = w - (U - u)
    equal = max(abs(x - u), abs(X - U)) < 0.001
    left_side, r = min(x, u), max(X, U)
    if not (allow_equal and equal):
        # The narrower bank may overhang a little. Bound centre drift
        # relative to the width change to exclude translated shafts.
        drift = abs((x + X) - (u + U)) / 2
        if not 1 < abs(delta) < w * 0.22 or drift > 0.75 * abs(delta) + 0.05:
            return
    if allow_equal:
        # Width on the exposed banks determines the rails. Include protrusions
        # in the replacement frame, but never absorb a distant arm or hook.
        span = stem.intersection(box(stem.bounds[0] - 1, low, stem.bounds[2] + 1, high))
        # A step exactly on the two boundaries leaves zero-area line fragments.
        if span.geom_type == "GeometryCollection":
            span = span.buffer(0)
        if span.is_empty or span.geom_type != "Polygon":
            return
        left_side, r = min(left_side, span.bounds[0]), max(r, span.bounds[2])
        if max(min(x, u) - left_side, r - max(X, U)) > 0.12 * w:
            return
    # Require clean continuation of the bar immediately to the left and right.
    for a, b in [(left_side - 6, left_side), (r, r + 6)]:
        if box(a, low, b, high).difference(bar).area > 0.01:
            return
        if bar.intersection(box(a, low - 3, b, low)).area > 0.01:
            return
        if bar.intersection(box(a, high, b, high + 3)).area > 0.01:
            if not (
                a == r
                and abs(X - U) < 0.01
                and abs(X - r) < 0.01
                and rising_shoulder(bar, r, low, high)
            ):
                return
    frame = box(left_side, low, r, high)
    if frame.difference(bar.union(stem)).area > 0.01:
        return
    cell = Polygon([(x, high), (X, high), (U, low), (u, low)])
    return frame, cell


def recover(bar, stem, levels):
    result = transition(bar, stem, levels, allow_equal=True)
    if not result:
        return
    frame, cell = result
    # Bound the amount of ink reassigned at an otherwise straight crossing.
    if cell.symmetric_difference(stem.intersection(frame)).area > 0.22 * cell.area:
        return
    replacement = stem.difference(frame).union(cell)
    complete = bar.union(frame)
    if (
        replacement.geom_type == "Polygon"
        and complete.geom_type == "Polygon"
        and replacement.symmetric_difference(stem).area + complete.symmetric_difference(bar).area
        > 0.01
    ):
        return complete, replacement


def evidence(stem, neighbors):
    crossings = []
    for bar in neighbors or ():
        if bar.geom_type != "Polygon" or not bar.intersects(stem):
            continue
        for levels in horizontal_bands(bar):
            result = transition(bar, stem, levels, allow_equal=True)
            if not result:
                continue
            frame, cell = result
            if (
                frame.difference(bar).area > 0.01
                or stem.intersection(frame).symmetric_difference(cell).area > 0.01
            ):
                return []
            a, b, c, d = list(cell.exterior.coords)[:4]
            if abs((b[0] - a[0]) - (c[0] - d[0])) < 0.001:
                continue  # Equal banks must pass, but do not prove a change of width.
            crossings.append(
                dict(
                    top=a[1],
                    bottom=c[1],
                    upper=round(b[0] - a[0], 3),
                    lower=round(c[0] - d[0], 3),
                )
            )
    return crossings


def stacked_stems(upper, lower):
    """A straight bridge to the underside of the next serif can have zero overlap."""
    if upper.disjoint(lower):
        return
    top_band, base_band = band(upper, 1), band(lower, 1)
    if not top_band or not base_band:
        return
    left, right = top_band
    lo, hi = base_band
    width = hi - lo
    if not lo < left < hi < right:
        return
    # The exposed cap on either side of the neck must continue across it.
    # A bridge to the return corner instead leaves a second lobe on the foot.
    for top, bottom, bridge in neck(upper, lower, 0.1 * width, 0.9 * width, width):
        (a, b), (c, d) = sorted(bridge.coords)
        if not (
            abs(a - left) < 0.05 * width
            and c < hi
            and 0 <= b - d < 0.3 * (c - a)
            and top.bounds[1] >= d - 0.04 * width
            and upper.bounds[1] < d - 0.2 * width
            and bottom.bounds[1] == lower.bounds[1]
            and top.bounds[3] == upper.bounds[3]
            and top.symmetric_difference(upper).area < 0.25 * upper.area
            and bottom.symmetric_difference(lower).area < 0.25 * lower.area
        ):
            continue
        cap = [(x, y) for x, y in bottom.exterior.coords if y > d - 0.3 * width]
        start, tip = min(cap), max(cap)
        if not (
            abs(start[0] - lo) < 0.05 * width
            and tip[0] > hi + 0.15 * width
            and start[1] >= b >= d > tip[1]
        ):
            continue
        face = LineString([start, tip])
        if max(face.distance(Point(p)) for p in bridge.coords) < 0.04 * width:
            return top, bottom


def stacked_seam(upper, lower, *, vertical=False):
    """Join two shared reentrant corners at a vertical foot / next cap contact."""
    if upper.geom_type != "Polygon" or lower.geom_type != "Polygon":
        return
    x, y, X, Y = upper.bounds
    if not (
        40 < X - x < 130
        and Y - y > 100
        and y - 1 < lower.bounds[3] < y + 100
        and lower.bounds[1] < y - 100
    ):
        return
    if vertical:
        fixed = stacked_stems(upper, lower)
        if fixed:
            return fixed
    if upper.intersection(lower).area <= 2:
        return
    ink = upper.union(lower)
    if ink.geom_type != "Polygon" or sum(Polygon(r).area for r in ink.interiors) > 0.01:
        return
    pts = list(ink.exterior.coords)[:-1]
    corners = []
    for i, (a, b) in enumerate(pts):
        if not (y - 0.01 <= b < y + 32 and x - 0.01 <= a <= X + 0.01):
            continue
        u, v = pts[i - 1]
        s, t = pts[(i + 1) % len(pts)]
        turn = (a - u) * (t - b) - (b - v) * (s - a)
        if (turn if ink.exterior.is_ccw else -turn) >= -0.01:
            continue
        if max(g.boundary.distance(Point(a, b)) for g in (upper, lower)) < 0.001:
            corners.append(i)
    # A fully duplicated cap can contribute its lower return corner too.
    if len(corners) == 3:
        bottom = min(corners, key=lambda i: pts[i][1])
        if all(pts[j][1] - pts[bottom][1] > 15 for j in corners if j != bottom):
            corners.remove(bottom)
    if len(corners) != 2:
        return
    i, j = corners
    a, b = pts[i]
    c, d = pts[j]
    if not (8 < abs(a - c) < 75 and abs(b - d) < 0.35 * abs(a - c)):
        return
    parts = [Polygon(pts[i : j + 1]), Polygon(pts[j:] + pts[: i + 1])]
    if not all(g.is_valid and not g.is_empty for g in parts):
        return
    top, bottom = sorted(parts, key=lambda p: p.bounds[3], reverse=True)
    if (
        abs(top.bounds[3] - Y) < 0.01
        and abs(bottom.bounds[1] - lower.bounds[1]) < 0.01
        and bottom.bounds[3] <= max(b, d) + 10
        and top.bounds[1] >= y - 1
        and top.symmetric_difference(upper).area < upper.area * 0.18
        and bottom.symmetric_difference(lower).area < lower.area * 0.18
        and top.union(bottom).symmetric_difference(ink).area < 0.01
    ):
        return top, bottom
