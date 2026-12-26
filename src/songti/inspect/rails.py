"""Independent traces of ink at intersections, using saved outlines only.

For a roughly upright stroke, a transverse bar next to its endpoint may
have absorbed the upright's corner. Detect protrusions beyond the straight
part of that bar, or a stroke terminating inside a continuation of itself.
Tests do not use stroke names or the provenance of the cuts.
"""

from shapely.geometry import LineString, Point


def intervals(shape, x, y):
    cut = LineString([(x, y - 250), (x, y + 250)]).intersection(shape)
    for part in getattr(cut, "geoms", [cut]):
        if not part.is_empty and part.geom_type == "LineString":
            _, lo, _, hi = part.bounds
            yield lo, hi


def edge(shape, x, y):
    choices = [
        (lo, hi)
        for lo, hi in intervals(shape, x, y)
        if lo - 20 <= y <= hi + 20 and 8 < hi - lo < 72
    ]
    return choices[0] if len(choices) == 1 else None


def horizontal_range(median):
    a, b = median[0], median[1]
    if b[0] <= a[0] or abs(b[1] - a[1]) > 0.35 * (b[0] - a[0]):
        return
    right = a
    for p in median[1:]:
        if p[0] < right[0] or abs(p[1] - a[1]) > 0.15 * (p[0] - a[0]) + 3:
            break
        right = p
    if right[0] - a[0] >= 112:
        return a, right


def rail_checks(polys, lines):
    bars = []
    for j, line in enumerate(lines):
        span = horizontal_range(line)
        if span:
            # A damaged outline may have several disconnected components.
            # A serif on a separate island cannot belong to this contact.
            for part in getattr(polys[j], "geoms", (polys[j],)):
                if part.geom_type == "Polygon" and not part.is_empty:
                    bars.append((j, *span, part))
    for i, stroke in enumerate(lines):
        a, b = stroke[0], stroke[-1]
        if a[1] - b[1] < 130 or abs(a[0] - b[0]) > 0.12 * (a[1] - b[1]):
            continue
        x, y = a
        for j, left, right, bar in bars:
            if i == j:
                continue
            region = polys[i]
            if (
                x - 16 <= left[0] <= x + 55
                and abs(left[1] - y) < 60
                and bar.bounds[0] < x - 5
                and right[0] - x >= 154
                and region.distance(bar) < 0.25
            ):
                # The horizontal limb's leftmost tip extends past the
                # vertical axis. Check whether this tip also contains a
                # piece of the sloping serif above the horizontal rail.
                upper = edge(bar, x + 65, left[1])
                inner = edge(bar, x + 104, left[1])
                if upper and inner and abs(upper[1] - inner[1]) < 2:
                    tip = max(
                        (p[1] for p in bar.exterior.coords if p[0] < x and abs(p[1] - y) < 65),
                        default=upper[1],
                    )
                    rise = tip - upper[1]
                    if rise >= 12:
                        yield dict(
                            kind="框角越过竖轴",
                            strokes=[i + 1, j + 1],
                            rise=round(rise, 1),
                            at=[round(x), round(tip)],
                        )
            for end, pt in enumerate((a, b)):
                x0, y0 = pt
                if not left[0] + 90 <= x0 <= right[0] - 90:
                    continue
                # Axis of the straight portion of a cross bar. Large
                # displacement at a *contact* points to a T-shaped stub.
                yy = left[1] + (right[1] - left[1]) * (x0 - left[0]) / (right[0] - left[0])
                gap = (yy - y0) * (1 if end == 0 else -1)
                if not 74 < gap < 285 or bar.distance(Point(pt)) > 21:
                    continue
                if region.distance(bar) > 0.35:
                    continue
                left_arm, right_arm = [edge(bar, x0 + dx, yy) for dx in [-65, 65]]
                if (
                    left_arm
                    and right_arm
                    and abs(left_arm[1] - right_arm[1]) < 4
                    and abs(left_arm[0] - right_arm[0]) < 4
                    and any(
                        hi - lo > gap * 0.9 and lo <= yy <= hi for lo, hi in intervals(bar, x0, yy)
                    )
                ):
                    yield dict(kind="邻横带入竖段", strokes=[i + 1, j + 1], gap=round(gap, 1))
                break
