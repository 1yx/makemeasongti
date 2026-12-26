"""Shared operations on one closed outline and its directed trace."""

import re
from math import ceil, dist

from shapely.geometry import LineString, Point

from songti.repair.shapes import poly


def coord(p):
    return tuple(round(float(x), 4) for x in p)


def strings(p):
    return [f"{x:.9f}".rstrip("0").rstrip(".") or "0" for x in p]


def segments(path):
    first = path.split(" M ")[0]
    edges = [(name, values.split()) for name, values in re.findall(r"([MLQC])([^MLQCZ]+)", first)]
    name, origin = edges.pop(0)
    if name != "M" or len(origin) != 2:
        raise ValueError("缺少笔画起点")
    if origin != edges[-1][1][-2:]:
        edges.append(("L", origin))
    return edges


def end(edge):
    return tuple(map(float, edge[1][-2:]))


def replace_run(edges, start, steps):
    path = edges[start:] + edges[:start]
    keep = [("M", path[0][1][-2:]), ("L", path[steps][1][-2:]), *path[steps + 1 :], path[0]]
    return " ".join(v for cmd, nums in keep for v in (cmd, *nums)) + " Z"


def from_edges(edges):
    return (
        "M "
        + " ".join(edges[-1][1][-2:])
        + " "
        + " ".join(v for cmd, p in edges for v in (cmd, *p))
        + " Z"
    )


def equivalent(a, b, left, right):
    x, y = poly(left), poly(right)
    if any(c.is_empty or c.geom_type != "Polygon" or c.interiors for c in (x, y)):
        return False
    # Independent 24-segment flattening of a quadratic and of its two
    # subdivisions can differ slightly even where their Béziers coincide.
    return (a | b).symmetric_difference(x | y).area < 0.05


def line_to(p):
    return ("L", strings(p))


def reroute(trace, head, shape, clearance):
    """Connect at a section center while keeping the original approach."""
    for i, point in enumerate(trace[1:], 1):
        distance = dist(point, head)
        if distance > 154:
            break
        if distance < clearance:
            continue
        step = ceil(distance / 84)
        route = [
            [round(x + (y - x) * j / step, 3) for x, y in zip(head, point)] for j in range(step)
        ]
        route += trace[i:]
        curve = LineString(route)
        if curve.is_simple and shape.covers(curve):
            return route


def within(paths, traces):
    for path, line in zip(paths, traces, strict=True):
        if not line:
            return False
        outline = poly(path)
        trace = LineString(line)
        if not (
            trace.is_simple
            and outline.geom_type == "Polygon"
            and not outline.interiors
            and outline.covers(trace)
        ):
            return False
    return True


def reversed_lines(edges):
    return {(end(r), end(edges[j - 1])): j for j, r in enumerate(edges) if r[0] == "L"}


def stroke_end(trace, outline, gate, *, trim=0.9):
    """End a converging stroke near the midline of its actual section.

    The normal points into one of the two strokes. Use a small one-sided
    inset, keep a surviving approach point, and drop the spurious terminal
    arc. Never extrapolate outside the new contour.
    """
    a, b = gate
    d = dist(a, b)
    if d < 1:
        return
    mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
    nx, ny = (a[1] - b[1]) / d, (b[0] - a[0]) / d
    match = None
    for margin in (1.75, 2.5, 3.25):
        for s in (1, -1):
            candidate = [round(mx + nx * margin * s), round(my + ny * margin * s)]
            if (
                outline.contains(Point(candidate))
                and outline.boundary.distance(Point(candidate)) > 0.8
            ):
                match = candidate
                break
        if match:
            break
    if not match:
        return
    for i in range(len(trace) - 2, -1, -1):
        if dist(match, trace[i]) < d * trim or not outline.covers(Point(trace[i])):
            continue
        if dist(match, trace[i]) > 125:
            break
        count = ceil(dist(match, trace[i]) / 87)
        steps = [
            [round(x + (y - x) * s / count, 4) for x, y in zip(trace[i], match)]
            for s in range(1, count)
        ]
        proposed = trace[: i + 1] + steps + [match]
        line = LineString(proposed)
        if line.is_simple and outline.covers(line):
            return proposed


def shared(edges):
    return {end(x): i for i, x in enumerate(edges)}
