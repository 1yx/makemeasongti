"""Candidates at shared outline interfaces. No display probes as inputs.

A corner on a stroke must be explained by the actual adjoining fragment and
the ink at that interface. No fitted pen radius or pixel morphology is used.
"""

from math import dist

from shapely.geometry import LineString, Point

from songti.repair.caps import line_to, reroute, stroke_end, within
from songti.repair.contact import end, from_edges, segments
from songti.repair.landing import terminal
from songti.repair.passes import single_pass
from songti.repair.shapes import poly


def walk(path):
    edges = segments(path)
    for k, e in enumerate(edges):
        yield end(e), edges[k + 1 :] + edges[: k + 1]


def positive(trace, shape, head, bound):
    if (
        shape.covers(LineString(trace))
        and shape.boundary.distance(Point(trace[0])) > 1
        and dist(head, trace[0]) < bound
    ):
        return trace
    return reroute(trace, head, shape, 12)


def descending_branch(i, paths, traces, shapes, nodes, arcs):
    """A right-falling leg joins a bar just as it meets a falling carrier.

    One side of the leg is already anchored to the underside of the bar.
    Follow the other side up the carrier to the same level. This transfers
    the remaining triangle to the incoming leg and leaves the carrier whole.
    """
    t = traces[i]
    if t[1][1] != t[0][1] or t[1][0] <= t[0][0]:
        return
    for a, run in walk(paths[i]):
        if len(run) < 5 or any(e[0] != "L" for e in run[-1:] + run[:3]):
            continue
        b, c, d = map(end, run[:3])
        e = end(run[-2])
        if not ({a, b, c} <= nodes and d[1] == c[1] and e[1] == a[1]):
            continue
        if not (
            d[0] > c[0] + 25 and e[0] > a[0] + 25 and 16 < c[1] - a[1] < 45 and 6 < a[1] - b[1] < 72
        ):
            continue
        if not (0 < c[0] - b[0] < 36 and 0 < a[0] - b[0] < 40 and dist(t[0], c) < 45):
            continue
        joint = (b[0] + (a[1] - b[1]) * (c[0] - b[0]) / (c[1] - b[1]), a[1])
        if not 1 < a[0] - joint[0] < 30:
            continue
        support = LineString([b, c])
        neighbors = [
            k
            for k, v in enumerate(shapes)
            if k != i
            and v.intersects(shapes[i])
            and (support - v.boundary.buffer(0.001)).length < 0.001
        ]
        if not neighbors:
            continue
        for j, other in enumerate(paths):
            if j == i or j in neighbors or not shapes[i].intersects(shapes[j]):
                continue
            side = traces[j]
            if dist(side[0], b) > 70 or side[1][1] >= side[0][1]:
                continue
            for p, r in walk(other):
                if p != b or end(r[0]) != a or r[0][0] != "L" or r[-1][0] != "Q" or r[1][0] != "Q":
                    continue
                bar = from_edges([line_to(joint), *run[1:]])
                leg = from_edges([line_to(joint), *r])
                x, y = poly(bar), poly(leg)
                delta = (x | y) ^ (shapes[i] | shapes[j])
                if delta.area > 0.001 or shapes[i].area - x.area < 14:
                    continue
                head = [round((joint[0] + c[0]) / 2 + 2), t[0][1]]
                updated = positive(t, x, head, 8)
                start = [round((a[0] + joint[0]) / 2), round(a[1] - 2)]
                down = positive(side, y, start, 12)
                if not updated or not down or not within([bar, leg], [updated, down]):
                    continue
                return {i: (bar, updated), j: (leg, down)}, dict(
                    kind="横下缘接撇边，尖片归还斜笔",
                    strokes=[i + 1, j + 1, neighbors[0] + 1],
                    contacts=[a, joint, b, c],
                    area_px2=round((y - shapes[j]).area / 10.24**2, 5),
                    trace_heads=[[t[0], updated[0]], [side[0], down[0]]],
                    changed_footprint=round(delta.area, 6),
                )


def shoulder_below_drop(i, paths, traces, shapes, nodes, arcs):
    """A falling drop finishes just on a shoulder of the lower horizontal.

    Both slopes of that shoulder are visible in the typeface, but the
    interface has been cut directly from one foot to the opposite edge.
    """
    t = traces[i]
    if t[-1][1] > t[0][1] or t[-1][0] <= t[0][0]:
        return
    for a, r in walk(paths[i]):
        if r[-1][0] != "Q" or r[0][0] != "L" or r[1][0] != "L" or r[2][0] != "Q":
            continue
        b, c = map(end, r[:2])
        if (b, c) not in arcs["lines"] or not {a, b, c} <= nodes:
            continue
        if not (12 < c[0] - b[0] < 80 and 28 < c[1] - b[1] < 90 and 10 < a[0] - c[0] < 40):
            continue
        if not (0 < c[1] - a[1] < 28 and dist(a, t[-1]) < 42):
            continue
        for j, v in enumerate(paths):
            if j == i or not shapes[i].intersects(shapes[j]):
                continue
            tr = traces[j]
            if abs(tr[0][1] - tr[-1][1]) > 3 or tr[-1][0] - tr[0][0] < 140:
                continue
            for p, h in walk(v):
                if p != b or end(h[0]) != a or end(h[-2])[1] != b[1] or h[1][0] != "Q":
                    continue
                top = from_edges(r[1:])
                base = from_edges([line_to(c), *h])
                x, y = poly(top), poly(base)
                delta = (x | y) ^ (shapes[i] | shapes[j])
                if delta.area > 0.001 or shapes[i].area - x.area < 60:
                    continue
                # The lower contact is also the end of the exposed arc.
                # Keep the incoming sweep up to the place where it reaches
                # that arc, then end just inside the surviving underside.
                tip = [round(a[0]), round(a[1] + 0.7 * (c[1] - a[1]))]
                route = []
                for z in t:
                    if z[0] >= tip[0] or z[1] <= c[1] + 3:
                        break
                    if route and (z[0] < route[-1][0] or z[1] > route[-1][1]):
                        break
                    route.append(z)
                if len(route) < 3 or dist(route[-1], tip) > 52:
                    continue
                route.append(tip)
                if not route or not within([top, base], [route, tr]):
                    continue
                return {i: (top, route), j: (base, tr)}, dict(
                    kind="横峰两边归回下横，斜笔收在肩上",
                    strokes=[i + 1, j + 1],
                    contacts=[a, c, b],
                    area_px2=round((y - shapes[j]).area / 10.24**2, 5),
                    trace_tail=[t[-5:], route[-3:]],
                    changed_footprint=round(delta.area, 6),
                )


def borrowed_cap(i, paths, traces, shapes, nodes, arcs):
    """A quadratic ends in a neighboring serif, which shares the return side."""
    t = traces[i]
    if t[-1][0] >= t[0][0] or t[-1][1] > t[0][1] or len(t) < 5:
        return
    for a, f in walk(paths[i]):
        if f[0][0] != "Q" or f[1][0] != "L" or f[2][0] != "L" or f[3][0] != "Q":
            continue
        b, c, d = map(end, f[:3])
        if not {a, b, c, d} <= nodes or not 1 < dist(a, c) < 7 or dist(c, d) > 12:
            continue
        if not (20 < a[0] - b[0] < 65 and 6 < a[1] - b[1] < 32 and dist(t[-1], a) < 15):
            continue
        if min(dist(u, b) for u in t[-4:]) > 16:
            continue
        for j, v in enumerate(paths):
            if j == i or not shapes[i].intersects(shapes[j]):
                continue
            for p, h in walk(v):
                if p != c or h[0][0] != "L" or end(h[0]) != b or h[1][0] != "Q":
                    continue
                if h[-1][0] != "L" or end(h[-2])[0] >= b[0] or end(h[-2])[1] <= c[1]:
                    continue
                upper = from_edges(f[1:])
                lower = from_edges([line_to(a), f[0], *h[1:]])
                x, y = poly(upper), poly(lower)
                delta = (x | y) ^ (shapes[i] | shapes[j])
                if delta.area > 0.001 or shapes[i].area - x.area < 32:
                    continue
                tail = [v for v in t if v[0] > max(a[0], d[0]) + 12]
                if not (tail and t[: len(tail)] == tail):
                    continue
                last = [round((a[0] + d[0]) / 2 + 5), round((a[1] + d[1]) / 2 + 1)]
                route = tail + [last]
                if not within([upper, lower], [route, traces[j]]):
                    continue
                return {i: (upper, route), j: (lower, traces[j])}, dict(
                    kind="邻笔顶部原弧和原斜边相接",
                    strokes=[i + 1, j + 1],
                    contacts=[a, c, b],
                    source_curve=f[0],
                    area_px2=round((y - shapes[j]).area / 10.24**2, 5),
                    trace_tail=[t[-5:], route[-3:]],
                    changed_footprint=round(delta.area, 6),
                )


def finish_drop(i, paths, traces, shapes, nodes, arcs):
    """Anchor a compact falling terminal to the low join of its two curves."""
    t = traces[i]
    if len(t) < 4 or t[1][1] >= t[0][1]:
        return
    x0, y0, x1, y1 = shapes[i].bounds
    if not (65 < y1 - y0 < 246 and 50 < x1 - x0 < 144 and x1 - x0 < 1.55 * (y1 - y0)):
        return
    if t[0][1] < y1 - 20 or t[0][0] > x0 + 0.51 * (x1 - x0):
        return
    bottom = min(range(len(t)), key=lambda z: t[z][1])
    if not (2 <= bottom < len(t) - 1 and t[-1][1] > t[bottom][1] + 5 and len(t) - bottom <= 3):
        return
    if any(q[1] > p[1] for p, q in zip(t[:bottom], t[1 : bottom + 1])):
        return
    for a, r in walk(paths[i]):
        if a not in nodes or a[1] > y0 + 4 or r[-1][0] != "Q" or r[0][0] != "Q":
            continue
        p, z = end(r[-2]), end(r[0])
        if not (p[0] > a[0] > z[0] and p[1] > a[1] and z[1] > a[1]):
            continue
        if t[bottom][1] - a[1] < 8 or t[bottom][1] - a[1] > 40 or a[0] < t[0][0] + 18:
            continue
        if dist(a, t[bottom]) > 44 or not 12 < dist(t[bottom], t[-1]) < 52:
            continue
        stop = [round(a[0]), round(a[1] + 7)]
        route = t[:bottom] + [stop]
        if dist(t[bottom], stop) > 20 or dist(t[bottom - 1], stop) > 63:
            route = t[: bottom + 1] + [stop]
        if not within([paths[i]], [route]):
            continue
        return {i: (paths[i], route)}, dict(
            kind="点末依下部两原弧的连接处收笔",
            strokes=[i + 1],
            contacts=[a, p, z],
            trace_tail=[t[-4:], route[-3:]],
            changed_footprint=0,
        )


def folded_vertical_return(i, paths, traces, shapes, nodes, arcs):
    """Reconnect adjacent vertical walls sharing the end of a curved foot.

    Both nearly vertical pieces must originate at the same rail endpoints.
    The offending sideways return reaches a vertex of the other cap instead
    of the curved foot, and that cap carries the complete exposed arc.
    """
    trace = traces[i]
    if abs(trace[-2][0] - trace[-1][0]) > 2 or trace[-1][1] >= trace[-2][1]:
        return
    for a, f in walk(paths[i]):
        if a not in nodes or f[-1][0] != "L" or abs(end(f[-2])[0] - a[0]) > 2:
            continue
        for z in range(2, min(13, len(f) - 3)):
            b, c = end(f[z]), end(f[z + 1])
            if not ({b, c} <= nodes and b[0] == c[0] and abs(a[0] - b[0]) < 4):
                continue
            if not 22 < c[1] - b[1] < 86 or not 22 < a[1] - c[1] < 86:
                continue
            if f[z + 2][0] != "Q" or any(x[0] != "L" for x in f[: z + 2]):
                continue
            bend = max(map(end, f[:z]), key=lambda p: p[0])
            if bend not in nodes or not 30 < bend[0] - a[0] < 90 or not c[1] < bend[1] < a[1]:
                continue
            for j, other in enumerate(paths):
                if j == i or not shapes[i].intersects(shapes[j]):
                    continue
                for p, h in walk(other):
                    if p != b:
                        continue
                    finish = next((s for s, t in enumerate(h[: z + 1]) if end(t) == a), None)
                    if finish is None or any(t[0] != "L" for t in h[: finish + 1]):
                        continue
                    if not any(t[0] == "Q" and end(t) == bend for t in h[finish + 1 :]):
                        continue
                    upper = from_edges(f[z + 1 :])
                    stem = from_edges([line_to(c), *h[finish:]])
                    x, y = poly(upper), poly(stem)
                    delta = (x | y) ^ (shapes[i] | shapes[j])
                    if delta.area > 0.001 or not within([upper, stem], [trace, traces[j]]):
                        continue
                    return {i: (upper, trace), j: (stem, traces[j])}, dict(
                        kind="竖底原弧止于相邻竖身，移除跨到邻笔尖端的折返",
                        strokes=[i + 1, j + 1],
                        contacts=[a, b, c, bend],
                        changed_footprint=round(delta.area, 7),
                        area_px2=round((y ^ shapes[j]).area / 10.24**2, 6),
                    )


def adjoining_crest(i, paths, traces, shapes, nodes, arcs):
    """The stem's rectangular upper shoulder abuts an oblique carrier.

    Preserve the exposed top edge, including its original slant; follow
    the foot of the carrier into the exposed corner. Let the carrier keep
    the full strand above the corner.
    """
    trace = traces[i]
    if abs(trace[0][0] - trace[1][0]) > 3 or trace[1][1] >= trace[0][1] - 22:
        return
    for a, f in walk(paths[i]):
        b = end(f[0])
        if not ({a, b} <= nodes and 31 < b[1] - a[1] < 98 and 6 < b[0] - a[0] < 38):
            continue
        if f[0][0] != "L" or dist(a, trace[0]) > 50:
            continue
        for z in range(2, min(9, len(f) - 2)):
            c, d = end(f[z]), end(f[z + 1])
            if (c, d) not in arcs["lines"] or f[z + 2][0] != "Q":
                continue
            if not (6 < c[1] - a[1] < 36 and a[0] < c[0] < b[0] and 47 < d[0] - c[0] < 116):
                continue
            if not (2 < c[1] - d[1] < 22 and abs(trace[0][1] - c[1]) < 12):
                continue
            if any(t[0] != "L" for t in f[: z + 2]):
                continue
            wall = LineString([a, b])
            if any(wall.distance(Point(end(t))) > 6 for t in f[1 : z + 1]):
                continue
            for j, v in enumerate(paths):
                if j == i or not shapes[i].intersects(shapes[j]):
                    continue
                for p, h in walk(v):
                    if p != b or end(h[0]) != a or h[0][0] != "L":
                        continue
                    if h[-1][0] != "Q":
                        continue
                    upper = from_edges(f[z:])
                    leg = from_edges([*f[1 : z + 1], *h])
                    x, y = poly(upper), poly(leg)
                    delta = (x | y) ^ (shapes[i] | shapes[j])
                    if delta.area > 0.001 or x.area >= shapes[i].area:
                        continue
                    if not within([upper, leg], [trace, traces[j]]):
                        continue
                    return {i: (upper, trace), j: (leg, traces[j])}, dict(
                        kind="上肩短边止于斜笔，斜笔接回外侧余边",
                        strokes=[i + 1, j + 1],
                        contacts=[a, b, c, d],
                        area_px2=round((x ^ shapes[i]).area / 10.24**2, 6),
                        changed_footprint=round(delta.area, 7),
                    )


def tail_meets_stem(i, paths, traces, shapes, nodes, arcs):
    """A returning hook's upper side meets a vertical at its lower foot."""
    line = traces[i]
    if len(line) < 5 or line[-1][0] >= line[-2][0] or line[-1][1] <= line[-2][1] + 10:
        return
    for a, f in walk(paths[i]):
        b, c = map(end, f[:2])
        if not {a, b, c} <= nodes or f[2][0] != "Q" or f[-1][0] != "L":
            continue
        left = end(f[-2])
        if left[0] != a[0] or not 7 < a[1] - left[1] < 28 or a[1] != c[1]:
            continue
        if not (7 < c[0] - a[0] < 32 and abs(b[0] - a[0]) < 4 and 18 < b[1] - a[1] < 60):
            continue
        if dist(line[-1], b) > 25 or any(q[0] != "L" for q in f[:2]):
            continue
        for j, v in enumerate(paths):
            if i == j or not shapes[i].intersects(shapes[j]):
                continue
            for p, h in walk(v):
                if p != c or end(h[0]) != b or h[-1][0] != "Q" or end(h[1])[0] != b[0]:
                    continue
                lower = from_edges(f[1:])
                leg = from_edges([line_to(a), *h])
                x, y = poly(lower), poly(leg)
                delta = (x | y) ^ (shapes[i] | shapes[j])
                tail = stroke_end(line, x, [a, left], trim=1.7)
                if delta.area > 0.001 or not tail or not within([lower, leg], [tail, traces[j]]):
                    continue
                return {i: (lower, tail), j: (leg, traces[j])}, dict(
                    kind="钩尖上缘交给直落的竖脚",
                    strokes=[i + 1, j + 1],
                    contacts=[a, b, c],
                    trace_tail=[line[-4:], tail[-3:]],
                    area_px2=round((y ^ shapes[j]).area / 10.24**2, 6),
                    changed_footprint=round(delta.area, 7),
                )


def piece_of_drop(i, paths, traces, shapes, nodes, arcs):
    """An exposed quadratic attached to an upper drop by a reverse side."""
    if abs(traces[i][0][1] - traces[i][-1][1]) > 3:
        return
    for a, f in walk(paths[i]):
        b, c = end(f[0]), end(f[1])
        if not {a, b, c} <= nodes or f[0][0] != "Q" or f[1][0] != "L":
            continue
        if (
            a[1] != c[1]
            or not 1 < c[0] - a[0] < 12
            or not 7 < b[1] - a[1] < 35
            or not 8 < a[0] - b[0] < 50
        ):
            continue
        if end(f[-2])[1] != a[1] or end(f[2])[1] != a[1]:
            continue
        for j, v in enumerate(paths):
            if j == i or not shapes[i].intersects(shapes[j]):
                continue
            for p, h in walk(v):
                if p != c or end(h[0]) != b or h[-1][0] != "Q" or h[1][0] != "Q":
                    continue
                bar = from_edges(f[1:])
                upper = from_edges([line_to(a), f[0], *h[1:]])
                x, y = poly(bar), poly(upper)
                delta = (x | y) ^ (shapes[i] | shapes[j])
                if delta.area > 0.001 or not within([bar, upper], [traces[i], traces[j]]):
                    continue
                return {i: (bar, traces[i]), j: (upper, traces[j])}, dict(
                    kind="横上缘的小段原弧归还点尾",
                    strokes=[i + 1, j + 1],
                    contacts=[a, b, c],
                    source_curve=f[0],
                    area_px2=round((y ^ shapes[j]).area / 10.24**2, 6),
                    changed_footprint=round(delta.area, 7),
                )


def deep_frame(i, paths, traces, shapes, nodes, arcs):
    """Where a descending branch meets a box at its inclined upper left.

    The box is identifiable by its two opposed walls. The continuation of
    the third stroke covers the top. Only move the corner within that edge.
    """
    trace = traces[i]
    if trace[1][1] != trace[0][1] or trace[1][0] <= trace[0][0]:
        return
    for a, f in walk(paths[i]):
        b, c, d = map(end, f[:3])
        if a not in nodes or b in nodes or c not in nodes or end(f[-2])[1] != a[1]:
            continue
        if not d[1] == c[1] or d[0] < c[0] + 35 or c[0] - a[0] < 4 or c[0] - a[0] > 21:
            continue
        if not (
            19 < c[1] - a[1] < 40
            and b[0] < a[0] - 13
            and 2 < b[1] - c[1] < 16
            and dist(a, trace[0]) < 40
        ):
            continue
        for j, v in enumerate(paths):
            if j == i or not shapes[i].intersects(shapes[j]):
                continue
            for p, h in walk(v):
                z = end(h[-2])
                if p != b or end(h[0]) != a or end(h[1])[0] != a[0] or h[1][0] != "L":
                    continue
                if z not in nodes or z[0] >= b[0] or z[1] <= b[1] or z[0] != end(h[-3])[0]:
                    continue
                side = LineString([z, c])
                if side.distance(Point(b)) > 0.002:
                    continue
                supports = [
                    k
                    for k, s in enumerate(shapes)
                    if k not in (i, j) and (side - s.boundary.buffer(0.002)).length < 0.002
                ]
                if not supports:
                    continue
                bar = from_edges(f[1:])
                leg = from_edges([*h[:-1], line_to(c)])
                x, y = poly(bar), poly(leg)
                delta = (x | y) ^ (shapes[i] | shapes[j])
                if delta.area > 0.001:
                    continue
                new = terminal(trace, x, a, c)
                if not new or not within([bar, leg], [new, traces[j]]):
                    continue
                return {i: (bar, new), j: (leg, traces[j])}, dict(
                    kind="框横头沿斜撇退回左竖顶部",
                    strokes=[i + 1, j + 1, supports[0] + 1],
                    contacts=[a, b, c, z],
                    trace_head=[trace[0], new[0]],
                    area_px2=round((x ^ shapes[i]).area / 10.24**2, 6),
                    changed_footprint=round(delta.area, 7),
                )


def rebuild(glyph, ink):
    return single_pass(
        glyph,
        ink,
        (
            descending_branch,
            shoulder_below_drop,
            borrowed_cap,
            finish_drop,
            folded_vertical_return,
            adjoining_crest,
            tail_meets_stem,
            piece_of_drop,
            deep_frame,
        ),
    )
