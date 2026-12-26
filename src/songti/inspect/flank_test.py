"""Independent cross sections at the beginning of a straight bar.

A complete composite does not prove ownership at a meeting of three
strokes. Sample inside the original dark region and follow each side until
it meets the downstream neighbours. This test never uses an edited contour,
template score, opening kernel or the angle of a polygon vertex.
"""

from shapely import get_coordinates
from shapely.geometry import LineString, Point

from songti.inspect.independent import SCALE as PX
from songti.inspect.ink_joints import cross_section, vector


def sides(part, ink, x, y, first, second, offset):
    section = LineString(
        [(x - 5 / PX, y - offset / PX), (x + 5 / PX, y - offset / PX)]
    ).intersection(part)
    if section.geom_type != "LineString" or section.is_empty:
        return
    first_end, r = Point(section.coords[0]), Point(section.coords[-1])
    if (
        section.length * PX > 2.1
        or section.length * PX < 0.018
        or max(first_end.distance(first.boundary), r.distance(second.boundary)) * PX > 0.14
        or min(ink.boundary.distance(first_end), ink.boundary.distance(r)) * PX < 0.12
        or not ink.covers(section)
    ):
        return
    return section.length * PX


def side_arm(i, parts, paths, ink):
    p, line = parts[i], paths[i]
    x, y = line.coords[0]
    if (
        min(line.length * PX, (y - p.bounds[1]) * PX) < 2.35
        or (p.bounds[2] - x) * PX < 7.8
        or line.length * PX < 14
    ):
        return
    dx, dy = vector(line, 0, 6)
    if dx < 5.96 or abs(dy) > 0.25:
        return
    pts = get_coordinates(p)
    if not ((abs(pts[:, 0] - x) * PX < 3.5) & ((y - pts[:, 1]) * PX > 2.35)).any():
        return
    tip = Point(x, y)
    near = [j for j, r in enumerate(parts) if i != j and r.distance(tip) * PX < 3.2]
    if len(near) < 2:
        return
    spans = [cross_section(p, x + d / PX, y) for d in (2.5, 3.5, 4.5)]
    if not all(spans):
        return
    low = [(y - v[0]) * PX for v in spans]
    high = [(v[1] - y) * PX for v in spans]
    if (
        min(low + high) < 0.7
        or max(low + high) > 2.25
        or max(low) - min(low) > 0.12
        or max(high) - min(high) > 0.12
    ):
        return
    for j in near:
        for k in near:
            if j == k:
                continue
            spine = paths[j]
            branch = paths[k]
            t = spine.project(tip)
            lx, ly = vector(spine, t, 7)
            rx, ry = vector(branch, 0, 7)
            if (
                min(t, spine.length - t) * PX < 7
                or ly > -4.8
                or lx > 0.4
                or Point(branch.coords[0]).distance(tip) * PX > 4
                or ry > -4.8
                or rx < 1
            ):
                continue
            # Probe at several independent levels below the measured baseline.
            # A real straight terminal cannot shed an extra blade between
            # both adjacent strokes without its writing tip following it.
            widths = []
            for d in (0.35, 0.60, 0.85, 1.10, 1.35, 1.60, 1.85, 2.10):
                w = sides(p, ink, x, y, parts[j], parts[k], max(low) + d)
                if w is None:
                    break
                widths.append(w)
            if (
                len(widths) < 3
                or min(widths) > 0.92
                or any(b >= a - 0.012 for a, b in zip(widths, widths[1:]))
            ):
                continue
            return dict(
                kind="横起笔下探至两邻笔之间",
                strokes=[i + 1, j + 1, k + 1],
                affected=i + 1,
                bar_px=round(max(high) + max(low), 2),
                profiles_px=[round(w, 2) for w in widths],
            )


def warnings(parts, paths, ink):
    for i in range(len(parts)):
        if proof := side_arm(i, parts, paths, ink):
            yield proof
