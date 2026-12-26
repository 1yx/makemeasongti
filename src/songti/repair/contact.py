"""Propose restoring a straight local boundary hidden by the adjacent stroke.

Inputs are two outlines and their pen paths. The generator has no lookup by
character or stroke index, and does not contain an acceptance test.
"""

import math
import re
from dataclasses import dataclass

from shapely.geometry import LineString, Point, Polygon

from songti.repair.shapes import poly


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


def trade_curve(u, pu, v, pv):
    """Return a curved pen corner which protrudes from the adjacent outline.

    A very short base bounds a sliver. Its far end is at a vertex of the
    neighboring stroke, with the same exit point on both paths. Reuse the
    actual intervening quadratic segments for the neighbor.
    """
    a, b = poly(u), poly(v)
    ea, eb = segments(u), segments(v)
    anchors = {end(t): idx for idx, t in enumerate(eb)}
    for j, edge in enumerate(ea):
        tip = end(edge)
        if tip not in anchors:
            continue
        h = anchors[tip]
        exit_ = end(eb[(h + 1) % len(eb)])
        if eb[(h + 1) % len(eb)][0] != "L":
            continue
        run = ea[j:] + ea[:j]
        for m in range(2, min(len(run) - 2, 6)):
            if end(run[m]) != exit_ or not any(t[0] == "Q" for t in run[1 : m + 1]):
                continue
            for n in range(1, min(6, len(run) - m)):
                if any(t[0] != "L" for t in run[-n + 1 :] + [run[0]]) and n > 1:
                    continue
                start = end(run[-n])
                width = math.dist(start, exit_)
                if (
                    not 0.5 < width < 16
                    or math.dist(start, tip) < width * 3
                    or math.dist(start, tip) < 22
                ):
                    continue
                path = replace_run(ea, (j - n) % len(ea), n + m)
                rotated = eb[h:] + eb[:h]
                other = from_edges([rotated[0], *run[1 : m + 1], *rotated[2:]])
                if not equivalent(a, b, path, other):
                    continue
                if not poly(path).covers(LineString(pu)) or not poly(other).covers(LineString(pv)):
                    continue
                if (poly(path) & poly(other)).area > 0.1:
                    continue
                return (path, other), dict(kind="端部曲线转交", anchors=[start, tip, exit_])


def level_shoulder(u, v, *, support=False):
    """Restore a level edge by following two horizontal runs around a notch."""
    edges = segments(u)
    a, b = poly(u), poly(v)
    for j in range(len(edges)):
        r = edges[j:] + edges[:j]
        if r[0][0] != "L" or abs(end(r[0])[1] - end(r[-1])[1]) > 0.01:
            continue
        x, y = end(r[0])
        if b.distance(Point(x, y)) > 0.1:
            continue
        for m in range(2, min(len(r) - 2, 12)):
            if any(t[0] != "L" for t in r[1 : m + 2]):
                break
            x1, y1 = end(r[m])
            if max(abs(y - y1), abs(end(r[m + 1])[1] - y1)) > 0.01:
                continue
            if not 15 < abs(x - x1) < 108:
                continue
            if (x - end(r[-1])[0]) * (x1 - x) < 0 or (end(r[m + 1])[0] - x1) * (x1 - x) < 0:
                continue
            pts = [end(t) for t in r[1:m]]
            depth = max(abs(y - vy) for _, vy in pts)
            if depth < (0.01 if support else 12) or not all(
                b.distance(Point(p)) < 0.1 for p in pts
            ):
                continue
            candidate = replace_run(edges, j, m)
            c = poly(candidate)
            if (
                c.area - a.area < (0.1 if support else 80)
                or (a - c).area > 0.01
                or (c - (a | b)).area > 0.01
            ):
                continue
            return candidate, dict(
                kind="水平笔缘交口接续", anchors=[(x, y), (x1, y1)], depth=round(depth, 2)
            )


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


def narrow_branch(u, pu, v):
    """A long thin loop in a neighboring stroke may include quadratic pieces."""
    a, b = poly(u), poly(v)
    edges = segments(u)
    candidates = []
    for k in range(len(edges)):
        r = edges[k:] + edges[:k]
        start = end(r[0])
        if b.distance(Point(start)) > 0.05:
            continue
        for j in range(3, min(14, len(r) - 2)):
            stop = end(r[j])
            width = math.dist(start, stop)
            if not 1 < width < 8 or b.distance(Point(stop)) > 0.05:
                continue
            reach = max(math.dist(start, end(e)) for e in r[1:j])
            if not 6 * width < reach < 125:
                continue
            path = replace_run(edges, k, j)
            c = poly(path)
            if (
                c.is_empty
                or c.geom_type != "Polygon"
                or c.interiors
                or not c.covers(LineString(pu))
            ):
                continue
            diff = a - c
            if diff.area < 85 or (diff - b).area > 0.03 or (c - a).area > 0.03:
                continue
            candidates.append(
                (
                    path,
                    dict(
                        kind="邻笔内细长回折",
                        area=round(diff.area, 2),
                        depth=round(reach, 2),
                        anchors=[start, stop],
                    ),
                )
            )
    if candidates:
        return max(candidates, key=lambda item: item[1]["area"])


def repair_pair(u, pu, v, pv):
    """One local proposal, never a verdict. Keep simultaneous edits together."""

    def proof(label, suggestions):
        return dict(kind=label, segments=[t.details() for t in suggestions])

    def valid(m, n):
        return equivalent(poly(u), poly(v), m, n)

    for rev in (False, True):
        a, x, b, y = (v, pv, u, pu) if rev else (u, pu, v, pv)
        for solve in (trade_curve, adjacent):
            out = solve(a, x, b, y)
            if out:
                (m, n), reason = out
                return ((n, m) if rev else (m, n)), reason
        out = narrow_branch(a, x, b)
        if out:
            m, reason = out
            return ((u, m) if rev else (m, v)), reason
        out = crossing(a, x, b)
        if out:
            m = out[1].path
            return ((u, m) if rev else (m, v)), proof("穿横笔画两侧边缘接续", out)
    joint = turning_pair(u, pu, v, pv)
    if joint:
        a, b = joint[0]
        return (a.path, b.path), proof("两笔沿交界处同一条边接续", [a, b])
    i, j = proposal(u, pu, v), proposal(v, pv, u)
    if i or j:
        m, n = i.path if i else u, j.path if j else v
        if valid(m, n):
            return (m, n), proof("邻笔内多余尖角收回至两侧交点", [t for t in (i, j) if t])
    for rev in (False, True):
        a, x, b, y = (v, pv, u, pu) if rev else (u, pu, v, pv)
        result = level_shoulder(a, b)
        if result:
            m, reason = result
            return ((u, m) if rev else (m, v)), reason
        branch = [
            t
            for t in offers(a, x, b)
            if t.exposed < 1 and t.depth > 20 and t.depth > t.width and t.area > 0
        ]
        if branch:
            level = level_shoulder(b, a, support=True)
            if not level:
                continue
            m = branch[0].path
            n = level[0]
            pair = (n, m) if rev else (m, n)
            if valid(*pair):
                return pair, proof("交点下小尖角与水平边同时复原", [branch[0]])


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


def on_neighbors(g, pairs):
    """Inspect both members of each pair, plus strokes directly crossing it."""
    paths = g["strokes"].copy()
    lines = g["medians"]
    notes = []
    targeted = {i for t in pairs for i in t}
    for i, j in pairs:
        a, b = paths[i - 1], paths[j - 1]
        action = repair_pair(a, lines[i - 1], b, lines[j - 1])
        if action:
            (m, n), info = action
            if not equivalent(poly(a), poly(b), m, n):
                continue
            paths[i - 1], paths[j - 1] = m, n
            notes.append(dict(pair=[i, j], **info))
    for i in sorted(targeted):
        part = poly(paths[i - 1])
        for j, other in enumerate(paths, 1):
            if j == i or part.distance(poly(other)) > 0.01:
                continue
            reply = straighten_triangle(paths[i - 1], lines[i - 1], other, lines[j - 1])
            if reply:
                (paths[i - 1], paths[j - 1]), proof = reply
                notes.append(dict(pair=[i, j], **proof))
                part = poly(paths[i - 1])
                continue
            if j in targeted or (part & poly(other)).area < 100:
                continue
            correction = level_shoulder(paths[i - 1], other)
            if not correction:
                continue
            path, proof = correction
            if equivalent(part, poly(other), path, other):
                paths[i - 1] = path
                notes.append(dict(pair=[i, j], **proof))
                part = poly(path)
    for i, j, m, n, proof in mutual_notches(paths.copy()):
        if not equivalent(poly(paths[i]), poly(paths[j]), m, n):
            continue
        paths[i], paths[j] = m, n
        notes.append(proof)
    for i, q in enumerate(paths):
        a = poly(q)
        if a.covers(LineString(lines[i])) or q != g["strokes"][i]:
            continue
        for j, nbr in enumerate(paths):
            if i == j or (a & poly(nbr)).area < 10:
                continue
            out = rejoin_branch(q, lines[i], nbr, lines[j])
            if out:
                paths[i], paths[j], proof = out
                notes.append(dict(pair=[i + 1, j + 1], **proof))
                break
            out = level_shoulder(q, nbr)
            if out:
                paths[i], proof = out
                notes.append(dict(pair=[i + 1, j + 1], **proof))
                break
    changes = {i: q for i, (p, q) in enumerate(zip(g["strokes"], paths), 1) if p != q}
    return changes, notes
