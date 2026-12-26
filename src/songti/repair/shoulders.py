"""Reconnect adjacent crests using the original contour and reversed cut.

Candidate generation takes only the two local outlines, their trajectories
and the source ink. No display-scale defect test is used for the operation.
"""

from math import dist

from shapely.geometry import LineString, Point

from songti.repair.boundary import adjust
from songti.repair.branches import walk
from songti.repair.caps import line_to, reroute, stroke_end, within
from songti.repair.contact import end, from_edges, segments
from songti.repair.fragments import restore_set
from songti.repair.landing import terminal
from songti.repair.passes import single_pass
from songti.repair.shapes import poly


def shoulder_groups(path):
    """C→D is the right slope, D→B the quadratic, B→A the original cut."""
    ring = segments(path)
    for index, last in enumerate(ring):
        if last[0] != "Q" or ring[(index + 1) % len(ring)][0] != "L":
            continue
        b = end(last)
        cut = index + 1
        r = ring[cut:] + ring[:cut]
        start = -1
        while -start < min(len(r) - 2, 5) and r[start - 1][0] == "Q":
            start -= 1
        if start < -3 or r[start - 1][0] != "L":
            continue
        d = end(r[start - 1])
        if not (12 < d[0] - b[0] < 57 and 6 < d[1] - b[1] < 39):
            continue
        for n in range(1, 5):
            if r[n - 1][0] != "L":
                break
            a = end(r[n - 1])
            if not (12 < a[1] - b[1] < 74 and 12 < d[0] - a[0] < 119 and abs(b[0] - a[0]) < 79):
                continue
            if n > 1 and any(
                dist(end(q), a) + dist(end(q), b) > dist(a, b) + 0.001 for q in r[: n - 1]
            ):
                continue
            for h in range(start - 1, max(start - 6, n + 1 - len(r)), -1):
                if r[h][0] != "L":
                    break
                c = end(r[h - 1])
                if not (
                    6 < d[0] - c[0] < 95
                    and 0 < c[1] - d[1] < 54
                    and 2 < c[0] - a[0] < 66
                    and -2 < a[1] - c[1] < 18
                ):
                    continue
                if h < start - 1 and any(
                    dist(end(q), c) + dist(end(q), d) > dist(c, d) + 0.001 for q in r[h : start - 1]
                ):
                    continue
                yield a, b, c, d, r[n:h], r[h:]


def reversed_cut(path, a, b):
    for p, r in walk(path):
        if p != a:
            continue
        for z, t in enumerate(r[:5]):
            if t[0] != "L" or dist(a, end(t)) + dist(b, end(t)) > dist(a, b) + 0.001:
                break
            if end(t) == b:
                yield r[z + 1 :]
                break


def touch_pose(t, a, b, c, d):
    """Look for a descending entry or a turn from a bar into the leg."""
    if t[-1][1] > b[1] - 36:
        return
    if min(dist(t[0], a), dist(t[0], b)) < 62 and t[0][1] >= b[1] - 4:
        if t[1][1] < t[0][1] and t[1][0] <= t[0][0] + 12:
            return "start"
        if (
            abs(t[1][1] - t[0][1]) < 4
            and t[0][0] - t[1][0] > 36
            and a[1] == c[1]
            and d[0] - c[0] > 27
            and t[0][1] - t[-1][1] > 22
        ):
            return "fall"
    if (
        t[0][0] < a[0] - 100
        and abs(t[1][1] - t[0][1]) < 3
        and t[1][0] > t[0][0] + 30
        and abs(t[-2][0] - t[-1][0]) < 3
        and abs(t[-1][0] - b[0]) < 42
        and t[-1][1] < t[-2][1]
        and abs(b[0] - a[0]) < 15
        and b[1] < t[0][1] < a[1]
    ):
        return "bend"


def restore_start(t, shape, pose, prior, a, b, c, d):
    # Extend an ascending start only if the slant is also the leading edge.
    if pose == "fall":
        new = [round((c[0] + d[0] + b[0]) / 3), round((c[1] + d[1] + b[1]) / 3)]
        return reroute(t, new, shape, 18) or t
    if (
        pose == "start"
        and prior[1] < a[1]
        and a[1] - t[0][1] > 23
        and t[0][0] > c[0]
        and d[0] - c[0] > 39
        and t[0][0] - t[1][0] > 12
    ):
        y = c[1] + (d[1] - c[1]) * (t[0][0] - c[0]) / (d[0] - c[0])
        return reroute(t, [t[0][0], round(y - 3)], shape, 18) or t
    return t


def return_crest(i, paths, traces, shapes, nodes, arcs):
    for a, b, c, d, keep, cap in shoulder_groups(paths[i]):
        if (c, d) not in arcs["lines"] or not {a, b, c, d} <= nodes or len(keep) < 3:
            continue
        exposed = {v for _, v, _ in arcs["curves"]}
        if any(end(t) not in exposed for t in cap if t[0] == "Q"):
            continue
        for j, v in enumerate(paths):
            if i == j or not shapes[j].intersects(shapes[i]):
                continue
            t = traces[j]
            pose = touch_pose(t, a, b, c, d)
            if not pose:
                continue
            for rest in reversed_cut(v, a, b):
                if len(rest) < 3:
                    continue
                prior = end(rest[-2])
                error = None
                if rest[-1][0] == "L" and prior[0] < a[0] - 3:
                    error = c[1] - a[1] - (a[1] - prior[1]) * (c[0] - a[0]) / (a[0] - prior[0])
                    if abs(error) > 4:
                        continue
                elif rest[-1][0] != "Q" or prior[1] >= a[1]:
                    continue
                first = from_edges([line_to(a), *keep])
                second = from_edges([line_to(c), *cap, *rest])
                x, y = poly(first), poly(second)
                delta = (x | y) ^ (shapes[i] | shapes[j])
                if (
                    delta.area > 0.001
                    or (x - shapes[i]).area > 0.001
                    or (shapes[j] - y).area > 0.001
                ):
                    continue
                area = (y - shapes[j]).area
                if area < 88 or abs(area - (shapes[i] - x).area) > 0.001:
                    continue
                upper = traces[i]
                if not x.covers(LineString(upper)) or x.boundary.distance(Point(upper[-1])) < 0.8:
                    upper = adjust(upper, x, a, c) or stroke_end(upper, x, (a, c), trim=0.55)
                lower = restore_start(t, y, pose, prior, a, b, c, d)
                if not upper or not within([first, second], [upper, lower]):
                    continue
                return {i: (first, upper), j: (second, lower)}, dict(
                    kind="下笔的原斜肩与圆弧回归笔身",
                    strokes=[i + 1, j + 1],
                    contacts=[prior, a, c, d, b],
                    original_quadratics=sum(s[0] == "Q" for s in cap),
                    support_error=round(error, 5) if error is not None else None,
                    area_px2=round(area / 10.24**2, 6),
                    trace_tail=[traces[i][-3:], upper[-3:]],
                    trace_head=[t[0], lower[0]],
                    changed_footprint=round(delta.area, 6),
                )


def divided_shoulder(i, paths, traces, shapes, nodes, arcs):
    """A descending branch occupies the right half of a complete stroke cap.

    Require one continuous source line, a reversed cut returning to that line,
    two source shoulder curves, then a split into a left and a right leg.
    """
    t = traces[i]
    if t[1][1] >= t[0][1] or t[-1][0] >= t[0][0] - 75:
        return
    for tip, q in walk(paths[i]):
        if tip in nodes or q[-1][0] != "L" or dist(t[0], tip) > 52:
            continue
        a = end(q[-2])
        if a not in nodes or not 22 < tip[0] - a[0] < 90:
            continue
        first = next((s for s, e in enumerate(q[:6]) if end(e) in nodes), None)
        if first is None or any(e[0] != "L" for e in q[: first + 1]) or q[first + 1][0] != "Q":
            continue
        b = end(q[first])
        if not (25 < tip[1] - b[1] < 245 and 0 < tip[0] - b[0] < 26):
            continue
        for j, v in enumerate(paths):
            if j == i or not shapes[i].intersects(shapes[j]):
                continue
            u = traces[j]
            if dist(u[0], tip) > 35 or u[1][1] >= u[0][1] or u[-1][0] < u[0][0] + 70:
                continue
            for right in reversed_cut(v, b, tip):
                if len(right) < 6 or [s[0] for s in right[:3]] != ["L", "Q", "Q"]:
                    continue
                d = end(right[0])
                if (a, d) not in arcs["lines"] or LineString([a, d]).distance(Point(tip)) > 0.001:
                    continue
                if not 14 < d[0] - tip[0] < 77 or not 0 < tip[1] - d[1] < 37:
                    continue
                count = 4 if right[3][0] == "L" else 3
                if right[count][0] != "Q":
                    continue
                c = end(right[count - 1])
                if not (b[0] < c[0] < d[0] and b[1] < c[1] < d[1] and d[0] - c[0] >= 20):
                    continue
                if any(
                    not any(
                        r == end(right[z - 1]) and s == end(right[z]) for r, s, _ in arcs["curves"]
                    )
                    for z in (1, 2)
                ):
                    continue
                first_path = from_edges([*right[:count], line_to(b), *q[first + 1 : -1]])
                second_path = from_edges([line_to(c), *right[count:]])
                x, y = poly(first_path), poly(second_path)
                error = (x | y) ^ (shapes[i] | shapes[j])
                if (
                    error.area > 0.001
                    or (shapes[i] - x).area > 0.001
                    or (y - shapes[j]).area > 0.001
                ):
                    continue
                start = next((r for r in u if r[1] < c[1] - 8 and y.contains(Point(r))), None)
                if not start:
                    continue
                entry = None
                for frac in (0.15, 0.24, 0.35):
                    new = [round((1 - frac) * a + frac * b) for a, b in zip(c, start)]
                    entry = reroute(u, new, y, 14)
                    if entry and all(pt[1] > after[1] for pt, after in zip(entry[:3], entry[1:4])):
                        break
                    entry = None
                if not entry:
                    line = stroke_end(u[::-1], y, (b, c), trim=0.25)
                    if line:
                        entry = line[::-1]
                if not entry or not within([first_path, second_path], [t, entry]):
                    continue
                return {i: (first_path, t), j: (second_path, entry)}, dict(
                    kind="原斜肩的两截直边和圆弧重接，右支自分叉处落笔",
                    strokes=[i + 1, j + 1],
                    contacts=[a, tip, d, c, b],
                    trace_head=[u[:4], entry[:4]],
                    area_px2=round((shapes[j] - y).area / 10.24**2, 6),
                    changed_footprint=round(error.area, 6),
                )


def bar_borrowed_corner(i, paths, traces, shapes, nodes, arcs):
    trace = traces[i]
    if trace[-1][0] - trace[0][0] < 105 or abs(trace[0][1] - trace[-1][1]) > 3:
        return
    for a, r in walk(paths[i]):
        if a not in nodes or dist(trace[0], a) > 34 or r[0][0] != "L" or r[-1][0] != "L":
            continue
        z = next((z for z, t in enumerate(r[:6]) if end(t) in nodes), None)
        if not z or not all(t[0] == "L" for t in r[: z + 1]):
            continue
        b = end(r[z])
        if not (0 < b[1] - a[1] < 37 and 1 < a[0] - b[0] < 32 and dist(trace[0], b) < 24):
            continue
        if max(LineString([a, b]).distance(Point(end(e))) for e in r[:z]) < 5:
            continue
        if not min(end(e)[0] for e in r[:z]) < a[0] - 8:
            continue
        for j, v in enumerate(paths):
            if i == j or not shapes[i].intersects(shapes[j]):
                continue
            if next(reversed_cut(v, b, a), None) is None:
                continue
            u = from_edges(r[z:])
            first = poly(u)
            removed = shapes[i] - first
            if (
                removed.area < 27
                or (removed - shapes[j]).area > 0.001
                or (first - shapes[i]).area > 0.001
            ):
                continue
            new = terminal(trace, first, a, b)
            if not new or not within([u], [new]):
                continue
            return {i: (u, new)}, dict(
                kind="横画起笔接回邻笔直弦",
                strokes=[i + 1, j + 1],
                contacts=[a, b],
                old_vertices=list(map(end, r[:z])),
                area_px2=round(removed.area / 10.24**2, 6),
                trace_head=[trace[0], new[0]],
                changed_footprint=round((removed - shapes[j]).area, 6),
            )


def backward_arcs(target, arcs):
    """Short, ordered segments of the actual boundary ending at target."""
    sequences = [(target, [])]
    for _ in range(3):
        updated = []
        for b, f in sequences:
            for p, q, h in arcs["curves"]:
                if q == b and dist(p, target) < 67 and p[0] > b[0]:
                    updated.append((p, [h, *f]))
        sequences = updated
        yield from sequences


def straighten_supported(near, a, b, arcs):
    # A line goes under the bottom of a drop, or two contours touch at
    # one vertex where both curves are explicitly present in the source.
    for h in range(1, min(9, len(near) - 2)):
        p = end(near[-h - 1])
        if abs(p[1] - a[1]) > 4 or dist(p, b) > 44:
            continue
        for n in range(0, min(6, len(near) - h - 1)):
            q = a if n == 0 else end(near[n - 1])
            if near[-h - 1][0] != "L" or near[n][0] != "L" or p[1] != q[1] or p[0] >= q[0]:
                continue
            if end(near[-h - 2])[1] != p[1] or end(near[n])[1] != p[1]:
                continue
            if end(near[-h - 2])[0] + 36 >= p[0] or end(near[n])[0] <= q[0] + 36:
                continue
            return from_edges([line_to(q), *near[n:-h]]), "下方横画"
    for p, q, e in arcs["curves"]:
        if q != a or dist(p, a) > 52:
            continue
        for h in range(2, min(12, len(near) - 2)):
            if end(near[-h - 1]) != p or near[-h][0] != "Q":
                continue
            curve = tuple(map(float, e[1][:2]))
            ctrl = tuple(map(float, near[-h][1][:2]))
            if LineString([p, curve]).distance(Point(ctrl)) > 0.002:
                continue
            return from_edges([e, *near[:-h]]), "相切笔边"
    return None, None


def small_arc(i, paths, traces, shapes, nodes, arcs):
    for a, r in walk(paths[i]):
        if a not in nodes or r[0][0] != "L":
            continue
        cut = next((z for z, t in enumerate(r[:5]) if end(t) in nodes), None)
        if cut is None or not all(t[0] == "L" for t in r[: cut + 1]):
            continue
        b = end(r[cut])
        if not (14 < a[0] - b[0] < 55 and abs(b[1] - a[1]) < 17 and r[cut + 1][0] == "Q"):
            continue
        if any(dist(a, end(t)) + dist(end(t), b) > dist(a, b) + 0.002 for t in r[:cut]):
            continue
        curves = list(backward_arcs(b, arcs))
        curves.sort(key=lambda item: dist(a, item[0]))
        for p, seq in curves:
            if dist(a, p) > 32:
                continue
            for j, v in enumerate(paths):
                if j == i or not shapes[i].intersects(shapes[j]):
                    continue
                for near in reversed_cut(v, b, a):
                    if p == a:
                        other, label = straighten_supported(near, a, b, arcs)
                        if not other:
                            continue
                        first = from_edges([*seq, *r[cut + 1 :]])
                    else:
                        if near[-len(seq) :] != seq or end(near[-len(seq) - 1]) != p:
                            continue
                        first = from_edges([line_to(p), *seq, *r[cut + 1 :]])
                        other = from_edges([line_to(a), *near[: -len(seq)]])
                        label = "交会处"
                    x, y = poly(first), poly(other)
                    other_line = traces[j]
                    if (
                        p != a
                        and dist(other_line[0], p) < 10
                        and not y.covers(LineString(other_line))
                    ):
                        other_line = stroke_end(other_line[::-1], y, (a, p), trim=0.7)
                        other_line = other_line[::-1] if other_line else None
                    if not within([first, other], [traces[i], other_line]):
                        continue
                    area = (x - shapes[i]).area
                    delta = (x | y) ^ (shapes[i] | shapes[j])
                    if (
                        area < 32
                        or (shapes[i] - x).area > 0.001
                        or (y - shapes[j]).area > 1
                        or delta.area > 2
                    ):
                        continue
                    return {i: (first, traces[i]), j: (other, other_line)}, dict(
                        kind="圆弧从" + label + "归还同一段原曲线",
                        strokes=[i + 1, j + 1],
                        contacts=[a, p, b],
                        original_quadratics=len(seq),
                        trace_head=[traces[j][0], other_line[0]],
                        area_px2=round(area / 10.24**2, 6),
                        changed_footprint=round(delta.area, 6),
                    )


def interrupted_bar(i, paths, traces, shapes, nodes, arcs):
    """Follow both straight source sides of a bar interrupted by two joins.

    A side serif ends at the upper edge of the next bar. A descending arm
    starts on its lower edge. Match the fragments at the old three-way cut.
    """
    t = traces[i]
    if t[-1][0] - t[0][0] < 120 or abs(t[0][1] - t[-1][1]) > 3:
        return
    for a, r in walk(paths[i]):
        if r[-1][0] != "Q" or a not in nodes or dist(t[-1], a) > 28:
            continue
        n = next((z for z, q in enumerate(r[:9]) if end(q) in nodes), None)
        if not n or n < 2 or r[n + 1][0] != "Q" or any(q[0] != "L" for q in r[: n + 1]):
            continue
        b = end(r[n])
        junction = end(r[0])
        if not (6 < a[1] - b[1] < 28 and abs(a[0] - b[0]) < 6 and 12 < junction[0] - a[0] < 49):
            continue
        for j, v in enumerate(paths):
            if i == j or not shapes[i].intersects(shapes[j]):
                continue
            for p, h in walk(v):
                if p != a or end(h[-2]) != junction or h[0][0] != "L" or end(h[0])[1] != a[1]:
                    continue
                c = end(h[-3])
                if c not in nodes or c[0] <= junction[0] + 7 or not 22 < a[1] - c[1] < 41:
                    continue
                if end(h[-4])[1] != c[1] or end(h[-4])[0] <= c[0] + 33:
                    continue
                for k, w in enumerate(paths):
                    if k in (i, j) or not shapes[k].intersects(shapes[j]):
                        continue
                    for q, f in walk(w):
                        if q != c or end(f[-2]) != junction or f[0][0] != "Q":
                            continue
                        m = next(
                            (z for z in range(2, min(10, len(f) - 1)) if end(f[-z]) in nodes), None
                        )
                        if not m or m < 3 or any(e[0] != "L" for e in f[-m:]):
                            continue
                        d, side = end(f[-m]), end(f[-m - 1])
                        if (d, b) not in arcs["lines"] or (side, d) not in arcs["lines"]:
                            continue
                        if not (d[1] == side[1] == c[1] and d[0] < side[0] < c[0]):
                            continue
                        left = from_edges(r[n:])
                        middle = from_edges(
                            [*h[:-2], line_to(side), line_to(d), line_to(b), line_to(a)]
                        )
                        lower = from_edges([*f[:-m], line_to(c)])
                        x, y, z = map(poly, [left, middle, lower])
                        total = shapes[i] | shapes[j] | shapes[k]
                        delta = total ^ (x | y | z)
                        if (
                            delta.area > 0.001
                            or (x - shapes[i]).area > 0.001
                            or (z - shapes[k]).area > 0.001
                        ):
                            continue
                        tail = [round(min(a[0], b[0]) - 2), t[-1][1]]
                        trace = [*t[:-1], tail]
                        root = traces[k]
                        if not z.covers(LineString(root)):
                            entry = stroke_end(root[::-1], z, (side, c), trim=0.45)
                            if not entry:
                                continue
                            root = entry[::-1]
                        if not within([left, middle, lower], [trace, traces[j], root]):
                            continue
                        return {i: (left, trace), j: (middle, traces[j]), k: (lower, root)}, dict(
                            kind="横画上下两条原直边贯穿三笔交口",
                            strokes=[i + 1, j + 1, k + 1],
                            contacts=[a, b, d, side, c],
                            old_junction=junction,
                            trace_tail=[t[-1], tail],
                            trace_head=[traces[k][0], root[0]],
                            area_px2=round((y - shapes[j]).area / 10.24**2, 6),
                            changed_footprint=round(delta.area, 6),
                        )


def rebuild(glyph, ink):
    return single_pass(
        glyph,
        ink,
        (return_crest, divided_shoulder, bar_borrowed_corner, small_arc, interrupted_bar),
        prepare=restore_set,
    )
