"""Transfer or remove notches along a shared contour."""

import math

from shapely.geometry import LineString, Point, Polygon

from songti.repair.edges import end, equivalent, from_edges, replace_run, segments
from songti.repair.shapes import poly


def straighten_triangle(u, pu, v, pv):
    """An exact triangular indentation in a neighbor on a long straight side.

    The original boundary is used in reverse by the other outline. Both retain
    their original curves and axes. Reject triangles across an actual turn.
    """
    a, b = poly(u), poly(v)
    if (a & b).area > 0.02:
        return
    left, right = segments(u), segments(v)
    starts = {end(q): n for n, q in enumerate(right)}
    for k in range(len(left)):
        r = left[k:] + left[:k]
        p, t, q = (end(edge) for edge in r[:3])
        if q not in starts or any(edge[0] != "L" for edge in r[:4]):
            continue
        h = starts[q]
        s = right[h:] + right[:h]
        if end(s[1]) != t or end(s[2]) != p or s[1][0] != "L" or s[2][0] != "L":
            continue
        support = (end(r[-1]), p, q, end(r[3]))
        vertical = p[0] == q[0]
        run = [point[vertical] for point in support]
        if len(set(point[not vertical] for point in support)) != 1:
            continue
        if run not in (sorted(run), sorted(run, reverse=True)):
            continue
        arms = [abs(run[1] - run[0]), abs(run[-1] - run[-2])]
        if min(arms) < 13 or max(arms) < 55 or not min(run[1:3]) < t[vertical] < max(run[1:3]):
            continue
        area = Polygon([p, t, q]).area
        if area < 22:
            continue
        m, n = replace_run(left, k, 2), replace_run(right, h, 2)
        if not equivalent(a, b, m, n) or (poly(m) & poly(n)).area > 0.02:
            continue
        if not (poly(m).covers(LineString(pu)) and poly(n).covers(LineString(pv))):
            continue
        return (m, n), dict(
            kind="长直边与反向共边局部三角", anchors=[p, t, q], supports=arms, area=round(area, 3)
        )


def mutual_notches(paths):
    """Two crossing arcs with an artificial V attached to the same contact.

    On either side the tangent of each quadratic supports a short secant. The
    adjoining path supplies the entire missing triangle, preserving the ink.
    """
    lookup = {}

    def aligned(p, q, x, y):
        a, b = q[0] - p[0], q[1] - p[1]
        m, n = y[0] - x[0], y[1] - x[1]
        return a * m + b * n > 0.91 * math.hypot(a, b) * math.hypot(m, n)

    for i, path in enumerate(paths):
        es = segments(path)
        for j, edge in enumerate(es):
            if edge[0] != "Q":
                continue
            run = es[j:] + es[:j]
            start = end(run[0])
            prev = tuple(map(float, run[0][1][:2]))
            for steps in range(2, min(len(run) - 2, 7)):
                if any(t[0] != "L" for t in run[1 : steps + 1]):
                    break
                if run[steps + 1][0] != "Q":
                    continue
                stop = end(run[steps])
                newdir = tuple(map(float, run[steps + 1][1][:2]))
                if not 21 < math.dist(start, stop) < 102:
                    continue
                if not aligned(start, stop, prev, start) or not aligned(start, stop, stop, newdir):
                    continue
                mid = [end(t) for t in run[1:steps]]
                line = LineString([start, stop])
                deepest = max(mid, key=lambda p: line.distance(Point(p)))
                if line.distance(Point(deepest)) < 10:
                    continue
                patch = replace_run(es, j, steps)
                shape, old = poly(patch), poly(path)
                if (old - shape).area > 0.01 or shape.area - old.area < 75:
                    continue
                for k, other, left, right in lookup.get(deepest, []):
                    if i == k or not {left, right} & {start, stop}:
                        continue
                    if not equivalent(old, poly(paths[k]), patch, other):
                        continue
                    if (poly(other) - poly(paths[k])).difference(old).area > 0.01:
                        continue
                    if (shape - old).difference(poly(paths[k])).area > 0.01:
                        continue
                    yield (
                        i,
                        k,
                        patch,
                        other,
                        dict(
                            kind="双弧同凹点交叉接续",
                            anchors=[left, right, deepest, start, stop],
                            pair=[i + 1, k + 1],
                        ),
                    )
                lookup.setdefault(deepest, []).append((i, patch, start, stop))


def rejoin_branch(path, line, neighbor, other_line):
    """Transfer one side of a small counter to the adjacent pen stroke.

    A deep return attached along a narrow neck and pinched between two arcs
    can force a median to backtrack. Only move it if the neighboring path
    already owns the outside of the branch between two shared vertices.
    """
    a, b = poly(path), poly(neighbor)
    own = segments(path)
    other = segments(neighbor)
    points = {end(t): i for i, t in enumerate(other)}
    for i, edge in enumerate(own):
        r = own[i:] + own[:i]
        if edge[0] != "Q" or r[1][0] != "L":
            continue
        u, v = end(edge), end(r[1])
        if v not in points or not 25 < math.dist(u, v) < 95:
            continue
        for j in range(3, min(21, len(own) - 2)):
            if r[j][0] != "Q" or r[j + 1][0] != "Q":
                continue
            w, x = end(r[j - 1]), end(r[j])
            if w not in points or not 0.5 < math.dist(u, x) < 0.24 * math.dist(u, v):
                continue
            q = other[points[w] :] + other[: points[w]]
            pos = (points[v] - points[w]) % len(q)
            if not 1 <= pos <= 10 or any(t[0] != "L" for t in q[1 : pos + 1]):
                continue
            m = replace_run(own, i, j)
            n = from_edges([q[0], r[j], ("L", edge[1][-2:]), r[1], *q[pos + 1 :]])
            if not equivalent(a, b, m, n):
                continue
            old = LineString(line)
            c, d = poly(m), poly(n)
            if (a - c).area < 60 or (b - d).area > 0.05 or (c - a).area > 0.05:
                continue
            if old.difference(c).length < 20 or old.intersection(c).length < 0.5 * old.length:
                continue
            if not d.covers(LineString(other_line)):
                continue
            return (
                m,
                n,
                dict(
                    kind="内白旁窄颈支段沿共用弧端归还",
                    anchors=[u, v, w, x],
                    neck=round(math.dist(u, x), 3),
                    area=round((a - c).area, 3),
                    transfer=round((d - b).area, 3),
                ),
            )
