"""Repair a boundary shared by two strokes without adding new ink."""

import math

from shapely.geometry import LineString, Point

from songti.repair.edges import end, equivalent, from_edges, replace_run, segments
from songti.repair.notches import mutual_notches, rejoin_branch, straighten_triangle
from songti.repair.offers import adjacent, crossing, offers, proposal, turning_pair
from songti.repair.shapes import poly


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
