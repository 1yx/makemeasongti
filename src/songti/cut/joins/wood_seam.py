"""A falling stroke starting under a bar meets a continuous stem on its left rail."""

from shapely.geometry import LineString, Polygon, box


def stem_seam(bar, stem, falling, horizontal, vertical, lines):
    if not horizontal or not vertical:
        return None
    bottom, top = horizontal
    x, right = vertical
    width = right - x
    if (
        abs(falling.bounds[3] - bottom) > 0.01
        or not x - 0.01 <= falling.bounds[2] <= x + 0.25 * width
    ):
        return None
    shared = stem.intersection(falling)
    if shared.is_empty:
        return None
    y = shared.bounds[1]
    # Require original, exposed vertical edges on BOTH sides of the contact.
    rails = [
        (min(a[1], b[1]), max(a[1], b[1]))
        for a, b in lines
        if max(abs(a[0] - x), abs(b[0] - x)) < 0.01
    ]
    if not (
        any(abs(t - y) < 0.01 and y - b > width for b, t in rails)
        and any(abs(b - top) < 0.1 * (top - bottom) and t - top > width for b, t in rails)
    ):
        return None
    crossing = box(x, bottom, right, top)
    if not bar.covers(crossing) or not stem.covers(crossing):
        return None
    if shared.area > 0.001:
        # A fixed-size junction patch may end inside a long contact.
        # Trim only redundant ink against an intact, externally proven rail.
        seam = LineString([(x, y), (x, bottom)])
        if (
            bottom - y <= width
            or not stem.boundary.covers(seam)
            or not box(x, y, x + 0.25 * width, bottom).covers(shared)
        ):
            return None
        clean = falling.difference(stem)
        if (
            clean.geom_type != "Polygon"
            or clean.interiors
            or not clean.is_valid
            or not clean.boundary.intersection(stem.boundary).equals(seam)
        ):
            return None
        return stem, clean
    if shared.geom_type != "LineString" or abs(falling.bounds[2] - x) > 0.01:
        return None
    low, *_, high = sorted(shared.coords, key=lambda pt: pt[1])
    if not (
        abs(low[0] - x) < 0.01
        and abs(high[1] - bottom) < 0.01
        and 0.01 < x - high[0] < 0.55 * width
        and bottom - y > width
        and shared.hausdorff_distance(LineString([low, high])) < 0.01
    ):
        return None
    wedge = Polygon([low, high, (x, bottom)])
    if not stem.covers(wedge) or bar.intersection(wedge).area > 0.001:
        return None
    a, b = stem.difference(wedge), falling.union(wedge)
    if any(g.geom_type != "Polygon" or not g.is_valid or g.interiors for g in (a, b)):
        return None
    if not a.boundary.intersection(b.boundary).equals(LineString([low, (x, bottom)])):
        return None
    return a, b
