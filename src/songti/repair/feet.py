"""Recover the foot of a stroke and its approach to the terminal."""

from math import dist

from shapely.geometry import LineString

from songti.repair.edges import (
    end,
    equivalent,
    from_edges,
    line_to,
    reroute,
    reversed_lines,
    segments,
    within,
)
from songti.repair.shapes import poly


def foot(u, trace, v, other):
    """Move an exposed stem foot out of the neighboring horizontal.

    Require both x-aligned contacts and an uninterrupted stem above them.
    A foot may have multiple short lines from older curve subdivision.
    """
    if other[-1][1] >= other[-2][1] or abs(other[-1][0] - other[-2][0]) > 5:
        return
    if trace[1][0] <= trace[0][0] or abs(trace[1][1] - trace[0][1]) > 8:
        return
    left, right = segments(u), segments(v)
    peers = reversed_lines(right)
    for i, t in enumerate(left):
        a = end(left[i - 1])
        if left[i - 1][0] != "L" or end(left[i - 2])[0] < a[0] + 40 or end(left[i - 2])[1] != a[1]:
            continue
        if dist(trace[0], a) > 32:
            continue
        s = left[i:] + left[:i]
        for n in range(3, min(len(left) - 1, 12)):
            b = end(s[n - 1])
            if a[0] != b[0] or not 19 < b[1] - a[1] < 47 or s[n][0] != "L":
                continue
            if end(s[n])[1] != b[1] or end(s[n])[0] < b[0] + 38 or a[0] != end(s[0])[0]:
                continue
            if min(end(t)[1] for t in s[:n]) >= a[1] - 7 or not any(t[0] == "Q" for t in s[:n]):
                continue
            chord = (end(s[n - 2]), b)
            if chord not in peers:
                continue
            j = peers[chord]
            r = right[j:] + right[:j]
            if r[-1][0] != "L" or end(r[-2])[0] != b[0] or end(r[-2])[1] < b[1] + 20:
                continue
            if not 14 < b[0] - other[-1][0] < 50 or dist(other[-1], b) > 108:
                continue
            size = 1
            while (
                size < n - 1
                and r[size][0] == s[n - 1 - size][0] == "L"
                and end(r[size]) == end(s[n - 2 - size])
            ):
                size += 1
            new_u = from_edges([line_to(b), *s[n:]])
            new_v = from_edges([line_to(a), *s[: n - size], *r[size:]])
            ink_u, ink_v = poly(u), poly(v)
            if not equivalent(ink_u, ink_v, new_u, new_v):
                continue
            donor, receiver = poly(new_u), poly(new_v)
            area = ink_u.area - donor.area
            if area <= 0 or abs(area - (receiver.area - ink_v.area)) > 0.01:
                continue
            new_trace = trace
            if trace[0][0] - a[0] < 1.5:
                new_trace = reroute(trace, [round(a[0] + 2), round((a[1] + b[1]) / 2)], donor, 20)
            new_other = centered_tail(other, receiver)
            if not within([new_u, new_v], [new_trace, new_other]):
                continue
            return (
                new_u,
                new_trace,
                new_v,
                new_other,
                dict(
                    kind="横端带竖脚",
                    contact=[a, b],
                    returned=s[: n - size],
                    shared_segments=size,
                    transfer=round(area, 4),
                    trace_head=[trace[0], new_trace[0]],
                    trace_end=[other[-1], new_other[-1]],
                    change_in_footprint=round(((donor | receiver) ^ (ink_u | ink_v)).area, 6),
                ),
            )


def centered_tail(trace, shape):
    x, y = trace[-1]
    section = LineString([(x, y), (x, y - 130)]).intersection(shape)
    if section.geom_type != "LineString" or not 10 < section.length < 50:
        return trace
    route = reroute(trace[::-1], [x, round(y - section.length + 2)], shape, 24)
    return route[::-1] if route else trace


def shoulder(u, trace, v, other):
    """Restore an inclined stem cap when the horizontal enters its corner."""
    left, right = segments(u), segments(v)
    peers = reversed_lines(right)
    for i, t in enumerate(left):
        a, b = end(left[i - 1]), end(t)
        if t[0] != "L" or (a, b) not in peers or not 10 < a[0] - b[0] < 55:
            continue
        j = peers[a, b]
        s = left[i:] + left[:i]
        r = right[j:] + right[:j]
        c = end(s[1])
        d = end(r[-2])
        if s[1][0] != "L" or r[-1][0] != "L" or r[1][0] != "L":
            continue
        if a[0] != end(r[1])[0] or end(r[1])[1] >= a[1] - 20 or end(s[-2])[1] != a[1]:
            continue
        if not 9 < b[1] - c[1] < 32 or not 16 < c[1] - a[1] < 39 or not 1 < c[0] - a[0] < 18:
            continue
        if end(s[2])[1] != c[1] or end(s[2])[0] <= c[0] + 44 or d[0] > b[0] - 9:
            continue
        if abs((c[1] - b[1]) * (b[0] - d[0]) / (c[0] - b[0]) - (b[1] - d[1])) > 1.6:
            continue
        if dist(other[0], b) > 36 or dist(trace[0], b) > 58 or trace[1][0] <= trace[0][0]:
            continue
        new_u = from_edges(s[1:])
        new_v = from_edges([line_to(c), line_to(a), *r[1:]])
        ink_u, ink_v = poly(u), poly(v)
        if not equivalent(ink_u, ink_v, new_u, new_v):
            continue
        donor, receiver = poly(new_u), poly(new_v)
        area = ink_u.area - donor.area
        if area <= 0 or abs(area - (receiver.area - ink_v.area)) > 0.01:
            continue
        head = [round((a[0] + c[0]) / 2 + 2), round((a[1] + c[1]) / 2)]
        new_trace = reroute(trace, head, donor, 17)
        if not within([new_u, new_v], [new_trace, other]):
            continue
        return (
            new_u,
            new_trace,
            new_v,
            other,
            dict(
                kind="竖头斜肩",
                contact=[a, b],
                restored=[a, c],
                transfer=round(area, 4),
                trace_head=[trace[0], new_trace[0]],
                change_in_footprint=round(((donor | receiver) ^ (ink_u | ink_v)).area, 6),
            ),
        )


def foot_tip(u, trace, v, other):
    """Remove a second, diagonal tail leading out of a vertical.

    The adjacent curved downstroke begins exactly along the extrapolation
    of a shallow line on its upper side. Rejoin those two pieces, keeping
    the original return curve of the left-hand vertical.
    """
    if len(trace) < 3 or abs(trace[-1][0] - trace[-2][0]) > 3 or trace[-2][1] <= trace[-1][1] + 21:
        return
    left, right = segments(u), segments(v)
    peers = reversed_lines(right)
    for i, t in enumerate(left):
        a, b = end(left[i - 1]), end(t)
        if (
            t[0] != "L"
            or (a, b) not in peers
            or not 15 < a[0] - b[0] < 42
            or not 25 < b[1] - a[1] < 67
        ):
            continue
        j = peers[a, b]
        s = left[i:] + left[:i]
        r = right[j:] + right[:j]
        if s[-3][0] != "Q" or s[-2][0] != "L" or s[1][0] != "L" or r[1][0] != "Q":
            continue
        if end(s[1])[0] != b[0] or end(s[1])[1] < b[1] + 60:
            continue
        c, d, e = end(s[-3]), end(s[-2]), end(r[-2])
        if dist(c, d) > 5 or not e[0] + 5 < b[0] < c[0] or dist(trace[-1], a) > 26:
            continue
        if not b[1] > c[1] > a[1] + 22 or dist(other[0], b) > 28:
            continue
        predicted = (c[0] - b[0]) * (b[1] - e[1]) / (b[0] - e[0]) + b[1]
        if abs(predicted - c[1]) > 2:
            continue
        new_u = from_edges([line_to(b), *s[1:-2]])
        new_v = from_edges([line_to(c), *s[-2:], *r[1:]])
        ink_u, ink_v = poly(u), poly(v)
        if not equivalent(ink_u, ink_v, new_u, new_v):
            continue
        donor, receiver = poly(new_u), poly(new_v)
        area = ink_u.area - donor.area
        if area <= 0 or abs(area - (receiver.area - ink_v.area)) > 0.01:
            continue
        y = c[1] + (trace[-1][0] - c[0]) * (b[1] - c[1]) / (b[0] - c[0])
        route = reroute(trace[::-1], [trace[-1][0], round(y + 2)], donor, 20)
        if not route or not within([new_u, new_v], [route[::-1], other]):
            continue
        return (
            new_u,
            route[::-1],
            new_v,
            other,
            dict(
                kind="竖脚下的邻捺起笔",
                contact=[a, b],
                support=e,
                restored=[b, c],
                transfer=round(area, 4),
                trace_end=[trace[-1], route[0]],
                change_in_footprint=round(((donor | receiver) ^ (ink_u | ink_v)).area, 6),
            ),
        )
