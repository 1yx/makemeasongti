"""Recover small side roots, serifs and supporting edges."""

from math import dist

from shapely.geometry import LineString, Point

from songti.repair.edges import (
    coord,
    end,
    equivalent,
    from_edges,
    line_to,
    reroute,
    segments,
    shared,
    within,
)
from songti.repair.shapes import poly


def inside_serif(u, trace, v, other, ink):
    """A curved head travels into a vertical and returns to the same side."""
    first, second = segments(u), segments(v)
    adjacent = shared(second)
    for i, t in enumerate(first):
        if t[0] != "Q" or first[i - 1][0] != "L":
            continue
        s = first[i:] + first[:i]
        a, b = end(first[i - 1]), end(t)
        if a[0] - b[0] < 14 or a[0] - b[0] > 46 or end(s[-2])[0] != a[0]:
            continue
        if end(s[-2])[1] > a[1] - 28 or abs(a[1] - b[1]) > 12:
            continue
        for n in range(2, min(8, len(s) - 3)):
            c = end(s[n])
            if a[0] != c[0] or not 5 < c[1] - a[1] < 25 or c not in adjacent:
                continue
            if s[n + 1][0] != "L" or end(s[n + 1])[0] != c[0] or end(s[n + 1])[1] <= c[1]:
                continue
            if end(s[n + 1])[1] - c[1] < 20 and (
                s[n + 2][0] != "L" or end(s[n + 2])[0] != c[0] or end(s[n + 2])[1] < c[1] + 20
            ):
                continue
            if not all(x[0] == "L" for x in s[1 : n + 1]) or dist(other[0], c) > 65:
                continue
            r = second[adjacent[c] :] + second[: adjacent[c]]
            for size in range(1, n):
                join = end(s[size])
                if join not in adjacent or dist(join, b) > 4:
                    continue
                z = next(h for h, t in enumerate(r) if end(t) == join)
                if z > 5 or any(e[0] != "L" for e in r[1 : z + 1]):
                    continue
                new_u = from_edges([line_to(c), *s[n + 1 :]])
                new_v = from_edges([r[0], line_to(a), *s[: size + 1], *r[z + 1 :]])
                old, orig = poly(u), poly(v)
                if not equivalent(old, orig, new_u, new_v) or not within(
                    [new_u, new_v], [trace, other]
                ):
                    continue
                fresh, receiver = poly(new_u), poly(new_v)
                return (
                    new_u,
                    trace,
                    new_v,
                    other,
                    dict(
                        kind="侧壁交口接回撇头原弧",
                        contacts=[a, b, c, join],
                        returned=s[: size + 1],
                        recovered_area=round(old.area - fresh.area, 5),
                        changed_footprint=round(((fresh | receiver) ^ (old | orig)).area, 6),
                    ),
                )


def side_root(u, trace, v, other, ink, rest):
    """Trim a protruding rooted wedge at a vertical using the exposed entry.

    The upper curve of the outgoing stroke and both true sides of the
    vertical must be present. The restored point is the projection of the
    curve's nearest side onto the start, so its head retains finite width.
    """
    first, second = segments(u), segments(v)
    if trace[0][0] <= trace[1][0] or trace[0][1] <= trace[1][1]:
        return
    spine = poly(v)
    if not spine.covers(Point(trace[0])):
        return
    contacts = shared(second)
    for i, edge in enumerate(first):
        if edge[0] != "L" or first[i - 1][0] != "Q":
            continue
        s = first[i:] + first[:i]
        a = end(first[i - 1])
        for n in range(2, min(7, len(s) - 2)):
            b = end(s[n])
            if s[n + 1][0] != "Q" or b not in contacts or not all(t[0] == "L" for t in s[: n + 1]):
                continue
            if coord(b) not in ink or not 27 < b[0] - a[0] < 68 or not 58 < a[1] - b[1] < 127:
                continue
            if dist(a, trace[0]) > 72 or end(s[-2])[0] >= a[0] or end(s[n + 1])[0] >= b[0]:
                continue
            projected = (b[0], a[1])
            if not spine.covers(LineString([b, projected])):
                continue
            vertical = LineString([b, projected])
            if vertical.difference(spine.boundary).length > 0.005:
                continue
            tip = max(end(t)[0] for t in s[:n])
            if tip < b[0] + 29 or tip > b[0] + 77 or max(end(t)[1] for t in s[:n]) < a[1]:
                continue
            branches = max(end(t)[1] for t in s[:n])
            compound = branches > a[1] + 20 and abs(branches - a[1] - 30) < 5
            if not compound and not all(
                abs(end(e)[0] - tip) < 1 or abs(end(e)[0] - b[0]) < 1 for e in s[:n]
            ):
                continue
            new_u = from_edges([line_to(projected), line_to(b), *s[n + 1 :]])
            old = poly(u)
            shape = poly(new_u)
            delta = (old | spine) ^ (shape | spine)
            cover = []
            if delta.area > 0.001 and compound:
                for num, x in rest:
                    if (
                        x.boundary.intersection(LineString([a, projected])).length
                        < dist(a, projected) - 0.01
                    ):
                        continue
                    delta = delta - x
                    cover.append(num)
            if delta.area > 0.001:
                continue
            first_point = [round((a[0] + projected[0]) / 2), round(a[1] - 2)]
            new_trace = reroute(trace, first_point, shape, 0.86 * dist(projected, b))
            if not new_trace or not within([new_u], [new_trace]):
                continue
            if any(x[0] < y[0] for x, y in zip(new_trace[:3], new_trace[1:4])):
                continue
            return (
                new_u,
                new_trace,
                v,
                other,
                dict(
                    kind="撇头沿相邻直壁收回",
                    contacts=[a, b],
                    support=projected,
                    trace_head=[trace[:3], new_trace[:3]],
                    recovered_area=round(old.area - shape.area, 4),
                    covered_by=cover,
                    changed_footprint=round(delta.area, 6),
                ),
            )


def bar_foot(u, trace, v, other, ink):
    """A left-descending head lodged halfway in a horizontal band."""
    if trace[0][0] <= trace[1][0] or trace[0][1] <= trace[1][1]:
        return
    edges, frame = segments(u), segments(v)
    base = poly(v)
    if not base.covers(Point(trace[0])):
        return
    for i, t in enumerate(edges):
        if t[0] != "L" or edges[i - 1][0] != "Q":
            continue
        s = edges[i:] + edges[:i]
        a, b = end(s[-1]), end(s[0])
        if not (
            coord(a) in ink and coord(b) in ink and 21 < b[1] - a[1] < 38 and 15 < b[0] - a[0] < 68
        ):
            continue
        if not (
            base.boundary.distance(Point(a)) < 0.001 and base.boundary.distance(Point(b)) < 0.001
        ):
            continue
        if not a[0] < trace[0][0] < a[0] + 98 or trace[0][1] > b[1] + 2:
            continue
        c = end(s[1])
        revised = v
        if s[1][0] == "L" and c[0] == b[0] and c[1] < a[1] - 14:
            gate = (b[0], a[1])
            if not base.boundary.covers(LineString([a, gate])):
                continue
            new = from_edges([line_to(gate), *s[1:]])
        elif (
            all(t[0] == "L" for t in s[:4])
            and s[4][0] == "Q"
            and end(s[3])[1] == a[1]
            and end(s[2])[1] == a[1]
            and end(s[2])[0] > end(s[3])[0] > a[0] + 36
        ):
            gate = end(s[3])
            if not 0 < c[1] - a[1] < 6:
                continue
            matches = [
                k
                for k, t in enumerate(frame)
                if end(t) == c
                and end(frame[k - 1]) == end(s[2])
                and end(frame[(k + 1) % len(frame)]) == gate
            ]
            if len(matches) != 1:
                continue
            j = matches[0]
            revised = from_edges(frame[:j] + frame[j + 1 :])
            new = from_edges(s[3:])
        else:
            continue
        old = poly(u)
        if not equivalent(old, base, new, revised):
            continue
        shape = poly(new)
        head = [round((a[0] + gate[0]) / 2), round(a[1] - 2)]
        line = reroute(trace, head, shape, 16)
        if not line or not within([new, revised], [line, other]):
            continue
        return (
            new,
            line,
            revised,
            other,
            dict(
                kind="撇头起在上横底边",
                contacts=[a, b],
                gate=gate,
                trace_head=[trace[0], head],
                recovered_area=round(old.area - shape.area, 5),
                changed_footprint=round(((shape | poly(revised)) ^ (old | base)).area, 6),
            ),
        )


def below_slant(u, trace, v, other, ink):
    """A left endpoint of a bar reaches the underside of a falling curve."""
    if trace[1][0] < trace[0][0] + 31 or abs(trace[1][1] - trace[0][1]) > 4:
        return
    left, right = segments(u), segments(v)
    for i, edge in enumerate(left):
        a = end(left[i - 1])
        if (
            edge[0] != "L"
            or left[i - 1][0] != "L"
            or a[1] != end(left[i - 2])[1]
            or end(left[i - 2])[0] < a[0] + 67
        ):
            continue
        if end(edge)[0] != a[0] or not 16 < end(edge)[1] - a[1] < 38 or dist(trace[0], a) > 28:
            continue
        f = left[i:] + left[:i]
        for z, segment in enumerate(right):
            p, q = end(right[z - 1]), end(segment)
            if (
                segment[0] != "L"
                or not 12 < p[0] - a[0] < 33
                or not q[0] < a[0]
                or coord(p) not in ink
            ):
                continue
            if not 23 < p[1] - a[1] < 37 or q[1] >= p[1] - 13:
                continue
            y = p[1] + (a[0] - p[0]) * (p[1] - q[1]) / (p[0] - q[0])
            if not a[1] + 7 < y < end(edge)[1] - 4:
                continue
            if end(f[1]) == p:
                continue_at = f[1:]
            elif end(edge)[1] == p[1] == end(f[1])[1] and end(f[1])[0] > p[0] + 33:
                continue_at = [line_to(p), *f[1:]]
            else:
                continue
            new = from_edges([line_to((a[0], y)), *continue_at])
            old, holder = poly(u), poly(v)
            if not equivalent(old, holder, new, v):
                continue
            shape = poly(new)
            if shape.covers(LineString(trace)):
                line = trace
            else:
                y0 = round((p[1] + a[1]) / 2)
                px = a[0] + (p[0] - a[0]) * max(0, y0 - y) / (p[1] - y)
                line = reroute(trace, [round(px + 2), y0], shape, 22)
            if not line or not within([new], [line]):
                continue
            return (
                new,
                line,
                v,
                other,
                dict(
                    kind="横起贴邻笔下斜沿",
                    contacts=[p, q],
                    projection=[a[0], y],
                    trace_head=[trace[0], line[0]],
                    recovered_area=round(old.area - shape.area, 4),
                    changed_footprint=round(((shape | holder) ^ (old | holder)).area, 6),
                ),
            )
