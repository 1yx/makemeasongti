"""Recover a vertical start absorbed by an intersecting diagonal.

Only during splitting. All inputs are local outlines, independent of character,
stroke numbering, stroke names and component identity. Coordinates are y-up.
"""

from math import hypot

from shapely.geometry import Polygon


def ordered(poly):
    points = list(poly.exterior.coords)[:-1]
    return points[::-1] if poly.exterior.is_ccw else points


def diagonal_caps(points):
    # A vertical step and a nearly horizontal roof interrupt the smooth
    # left edge of a diagonal. Both tangents must support the same chord.
    for i, (u, v) in enumerate(points):
        x, y = points[i - 1]
        if abs(x - u) > 0.1 or not 7 < v - y < 66:
            continue
        a, b = points[(i + 1) % len(points)]
        if not (6 < a - u < 75 and -0.30 < (b - v) / (a - u) < 0.02):
            continue
        p, q = points[i - 2]
        r, s = points[(i + 2) % len(points)]
        if not (x > p and y > q and r > a and s > b and b > y):
            continue
        slope = (b - y) / (a - x)
        if (
            0.28 < slope < 2.75
            and abs((y - q) / (x - p) - slope) < 0.23
            and abs((s - b) / (r - a) - slope) < 0.23
        ):
            yield i


def crossings(parts):
    # Each lower stroke must already have the entire diagonal seam, a long
    # vertical rail and an outer cap pointing into the interrupted shoulder.
    coords = [
        ordered(p)
        if p.geom_type == "Polygon" and not p.is_empty and not p.interiors and p.is_valid
        else []
        for p in parts
    ]
    for n, points in enumerate(coords):
        for i in diagonal_caps(points):
            corner = u, v = points[i]
            a, b = right = points[(i + 1) % len(points)]
            x, y = points[i - 1]
            for m, stem in enumerate(coords):
                if not stem or m == n or abs(parts[m].bounds[0] - x) > 0.05:
                    continue
                for j, far in enumerate(stem):
                    foot, base = stem[j - 2], stem[j - 1]
                    if (
                        max(abs(foot[0] - x), abs(base[0] - x)) > 0.05
                        or base[1] - foot[1] < 60
                        or not 5 < y - base[1] < 120
                        or not 15 < far[0] - x < 155
                    ):
                        continue
                    # A narrow stem can disappear completely underneath the
                    # sweep. In that case the far end of the shared edge is
                    # on its right rail, not the exposed end of the roof.
                    slope = (b - v) / (a - u)
                    below = stem[(j + 1) % len(stem)]
                    roof = [corner, right]
                    if (
                        5 < far[0] - a < 110
                        and abs(far[1] - b) <= 25
                        and abs((far[1] - v) / (far[0] - u) - slope) <= 0.075
                    ):
                        pass
                    elif (
                        0 < far[0] - a < 36
                        and 8 < b - far[1] < 85
                        and abs(below[0] - far[0]) < 0.05
                        and far[1] - below[1] > 60
                    ):
                        hidden = (far[0], b + slope * (far[0] - a))
                        if hidden[1] <= far[1]:
                            continue
                        roof.append(hidden)
                    else:
                        continue
                    if not any(
                        hypot(p[0] - far[0], p[1] - far[1]) < 0.05
                        and hypot(q[0] - base[0], q[1] - base[1]) < 0.05
                        for p, q in zip(points[-1:] + points[:-1], points)
                    ):
                        continue
                    cut = Polygon(points[:i] + points[i + 1 :])
                    upright = Polygon(stem[:j] + roof + stem[j:])
                    old, lower = parts[n], parts[m]
                    if not (cut.is_valid and upright.is_valid and not cut.is_empty):
                        continue
                    if old.union(lower).symmetric_difference(cut.union(upright)).area > 0.001:
                        continue
                    if cut.difference(old).area > 0.001 or lower.difference(upright).area > 0.001:
                        continue
                    common = cut.intersection(upright)
                    if (
                        old.area - cut.area < 20
                        or not 10 < common.area < 0.18 * min(cut.area, upright.area)
                        or common.geom_type != "Polygon"
                    ):
                        continue
                    yield n, m, cut, upright


def restore(parts):
    """Emit corrected polygons plus the real ownership changes, if any."""
    out = list(parts)
    changes = []
    for _ in parts:
        hit = next(crossings(out), None)
        if hit is None:
            break
        i, j, pie, stem = hit
        changes.append(
            dict(
                rule="穿撇的竖笔缺少上端",
                strokes=[i + 1, j + 1],
                area=round(out[i].area - pie.area + stem.area - out[j].area),
            )
        )
        out[i], out[j] = pie, stem
    return out, changes
