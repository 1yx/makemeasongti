"""Measure candidate chords at local bends and crossings."""

import math
from dataclasses import dataclass

from shapely.geometry import LineString, Point

from songti.repair.edges import end, equivalent, from_edges, replace_run, segments
from songti.repair.shapes import poly


@dataclass
class Suggestion:
    path: str
    chord: list
    depth: float
    width: float
    node_count: int
    area: float
    exposed: float
    lost_line: float
    cause: str

    def details(self):
        return {
            k: (round(v, 3) if isinstance(v, float) else v)
            for k, v in vars(self).items()
            if k != "path"
        }


def offers(path, points, other, *, paired=False):
    edges = segments(path)
    own = poly(path)
    neighbor = poly(other)
    trace = LineString(points)
    for start in range(len(edges)):
        cmds = edges[start:] + edges[:start]
        a = end(cmds[0])
        if neighbor.distance(Point(a)) > 0.1:
            continue
        for steps in range(2, min(len(edges) - 1, 15)):
            if any(cmd != "L" for cmd, v in cmds[1 : steps + 1]):
                break
            b = end(cmds[steps])
            width = math.dist(a, b)
            if not 0 < width < 107 or neighbor.distance(Point(b)) > 0.1:
                continue
            mid = [end(t) for t in cmds[1:steps]]
            signed = [
                (a[1] - b[1]) * (x - a[0]) / width + (b[0] - a[0]) * (y - a[1]) / width
                for x, y in mid
            ]
            depth = max(map(abs, signed))
            if depth < (2 if paired else 7) or depth > 134:
                continue
            axis = min(abs(a[0] - b[0]), abs(a[1] - b[1])) / width
            if not paired and axis > 0.49 and depth < 1.6 * width:
                continue
            if depth < (0.03 if paired else 0.25) * width:
                continue
            if not all(neighbor.distance(Point(p)) < (45 if paired else 0.75) for p in mid):
                continue
            new = replace_run(edges, start, steps)
            shape = poly(new)
            if shape.is_empty or shape.geom_type != "Polygon" or shape.interiors:
                continue
            diff = own.symmetric_difference(shape)
            if (
                diff.area < 2
                or diff.area > 5000
                or (not paired and abs(own.area - shape.area) < diff.area * 0.84)
            ):
                continue
            uncovered = diff.difference(neighbor).area
            if not paired and uncovered > max(2, diff.area * 0.46):
                continue
            cause = (
                "邻笔内两条长边折返成窄刺"
                if depth > 3 * width
                else "远端越过交界"
                if depth > width
                else "交界处局部凹凸"
            )
            yield Suggestion(
                new,
                [a, b],
                depth,
                width,
                steps - 1,
                own.area - shape.area,
                uncovered,
                trace.difference(shape).length,
                cause,
            )


def turning_pair(path_a, points_a, path_b, points_b):
    """Where two terminal polygons interlock, try a common simple boundary.

    Every rewrite must leave the strokepair's entire footprint in place. An
    acute tooth belongs to this proposal class only if it lies between two
    shared boundary contacts. Neither stroke may gain a hole or lose its axis.
    """
    a, b = poly(path_a), poly(path_b)
    if a.intersection(b).area < 15:
        return []

    def alternatives(u, ps, v):
        for offer in offers(u, ps, v, paired=True):
            if offer.width < 2 or offer.width > 85:
                continue
            yield offer

    left = list(alternatives(path_a, points_a, path_b))
    right = list(alternatives(path_b, points_b, path_a))
    out = []
    for i in left:
        for j in right:
            if max(i.depth, j.depth) < 17:
                continue
            if max(i.width, j.width) > 1.7 * max(i.depth, j.depth):
                continue
            if min(abs(i.area), abs(j.area)) < 1:
                continue
            if i.width > 40 and i.area > 0 and i.depth < 0.6 * i.width:
                continue
            if j.width > 40 and j.area > 0 and j.depth < 0.6 * j.width:
                continue
            if max(i.lost_line, j.lost_line) > 55:
                continue
            if abs(i.area + j.area - a.intersection(b).area) > 1:
                continue
            f, g = poly(i.path), poly(j.path)
            if (f | g).symmetric_difference(a | b).area > 0.02:
                continue
            if (f.boundary & g.boundary).length < 6:
                continue
            out.append((i, j))
    return sorted(out, key=lambda ij: sum(t.lost_line for t in ij))


def proposal(path, points, neighbor):
    """Remove a detour into the neighbor if both visible ends outlive it."""
    choices = [
        t
        for t in offers(path, points, neighbor)
        if t.exposed < 0.01
        and t.area > 0
        and t.depth >= 17
        and (t.depth > t.width or (t.depth > 0.4 * t.width and t.lost_line < 0.01))
    ]
    if choices:
        return max(choices, key=lambda t: t.area)


def crossing(path, points, neighbor):
    """Restore the edges of a narrow pen crossing a straight band."""
    old = poly(path)
    line = LineString(points)
    adjacent = poly(neighbor)
    if line.intersection(adjacent).is_empty:
        return
    choices = [
        t
        for t in offers(path, points, neighbor)
        if t.exposed < 0.01 and t.area < -70 and 20 <= t.width <= 52 and t.depth > 9
    ]
    choices = [t for t in choices if abs(t.chord[0][1] - t.chord[1][1]) >= 0.86 * t.width]
    for i in sorted(choices, key=lambda t: t.area):
        for j in sorted(choices, key=lambda t: t.area):
            if i is j:
                continue
            (x, y), (u, v) = i.chord
            (m, n), (p, q) = j.chord
            if not (y < v and n > q and 16 < m - x < 114 and 16 < p - u < 114):
                continue
            if max(abs(n - v), abs(q - y)) > 2:
                continue
            if abs((x - u) - (p - m)) > 7:
                continue
            second = [t for t in offers(i.path, points, neighbor) if t.chord == j.chord]
            if second:
                both = poly(second[0].path)
                if both.difference(old | adjacent).area < 0.01 and old.difference(both).area < 0.01:
                    return (i, second[0])


def adjacent(u, pu, v, pv):
    """Split an overlap where two horizontal strokes meet on matching levels."""
    if not (abs(pu[0][1] - pu[-1][1]) < 5 and abs(pv[0][1] - pv[-1][1]) < 5):
        return
    if not (pu[0][0] < pv[0][0] < pu[-1][0] < pv[-1][0]):
        return
    left, right = segments(u), segments(v)
    a, b = poly(u), poly(v)
    p = a.bounds
    q = b.bounds
    if p[2] - q[0] < 34 or abs(p[1] - q[1]) > 0.1:
        return
    for k, edge in enumerate(left):
        x, y = end(edge)
        r = left[k:] + left[:k]
        if abs(x - q[0]) > 0.1 or not 18 < y - q[1] < 43:
            continue
        if any(t[0] != "L" for t in r[1:3]):
            continue
        if abs(end(r[1])[0] - p[2]) > 0.1 or abs(end(r[1])[1] - q[1]) > 0.1:
            continue
        for h, s in enumerate(right):
            if end(s) != (x, y):
                continue
            w = right[h:] + right[:h]
            if w[1][0] != "L" or w[-1][0] != "L":
                continue
            z, top = end(w[1])
            if abs(z - end(w[-1])[0]) > 0.1 or abs(top - y) > 0.1 or not 0 < z - x < 32:
                continue
            if abs(end(w[-2])[1] - q[1]) > 0.1 or abs(end(w[-2])[0] - z) > 0.1:
                continue
            # Keep the peak's edge as far as the original opposing left edge.
            cut = ("L", [str(x), str(q[1])])
            left_side = from_edges([r[0], cut, *r[2:]])
            vnew = from_edges([w[0], *w[1:-1], cut])
            if equivalent(a, b, left_side, vnew):
                return (left_side, vnew), dict(kind="同高横画接头", anchors=[(x, q[1]), (x, top)])
