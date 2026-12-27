"""Restore the sides of heads, wings and forked serifs."""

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
    stroke_end,
    within,
)
from songti.repair.shapes import poly


def centered_head(trace, shape):
    """Use opposite sides of a vertical as support for its top section."""
    if len(trace) < 2 or abs(trace[1][0] - trace[0][0]) > 8 or trace[1][1] >= trace[0][1] - 16:
        return trace
    x, y = trace[0]
    section = LineString([(x, y), (x, y + 150)]).intersection(shape)
    if section.geom_type != "LineString":
        return trace
    delta = section.length
    if not 9 < delta < 128:
        return trace
    route = reroute(trace, [x, round(y + delta - 2)], shape, 28)
    return route or trace


def lobe(u, trace, v, other):
    """A near-closed side branch contains a head of another stroke.

    Match a reverse directed chord. Only return a lobe when the new short
    line joins the two original contour fragments and its opposite stroke
    actually starts there. Handle either orientation of the chord.
    """
    left, right = segments(u), segments(v)
    peers = reversed_lines(right)
    for i, t in enumerate(left):
        if t[0] != "L":
            continue
        chord = (end(left[i - 1]), end(t))
        if chord not in peers or dist(*chord) < 35 or dist(*chord) > 185:
            continue
        if min(map(lambda x: dist(x, other[0]), chord)) > 58:
            continue
        j = peers[chord]
        for direction in (1, -1):
            for m in range(2, min(6, len(left) - 2)):
                pos = (i - m + 1) % len(left) if direction == -1 else i
                rotated = left[pos:] + left[:pos]
                a, b = end(rotated[-1]), end(rotated[m - 1])
                width = dist(a, b)
                if not 0.1 < width < 8 or width * 8 >= dist(*chord):
                    continue
                if any(dist(a, end(x)) > 160 for x in rotated[: m - 1]):
                    continue
                if direction == 1:
                    returned = [*rotated[1:m], line_to(a)]
                else:
                    returned = [line_to(a), *rotated[: m - 1]]
                new_u = from_edges([line_to(b), *rotated[m:]])
                new_v = from_edges(right[:j] + returned + right[j + 1 :])
                ink_u, ink_v = poly(u), poly(v)
                if not equivalent(ink_u, ink_v, new_u, new_v):
                    continue
                donor, receiver = poly(new_u), poly(new_v)
                area = ink_u.area - donor.area
                if not 120 < area < 5800 or abs(area - (receiver.area - ink_v.area)) > 0.01:
                    continue
                if not donor.covers(LineString(trace)):
                    continue
                new_other = centered_head(other, receiver)
                if not within([new_u, new_v], [trace, new_other]):
                    continue
                return (
                    new_u,
                    trace,
                    new_v,
                    new_other,
                    dict(
                        kind="窄接点外的邻笔起笔",
                        contact=chord,
                        restored=[a, b],
                        branch=[end(x) for x in rotated[:m]],
                        width=round(width, 3),
                        transfer=round(area, 4),
                        trace_head=[other[0], new_other[0]],
                        change_in_footprint=round(((donor | receiver) ^ (ink_u | ink_v)).area, 6),
                    ),
                )


def wing(u, trace, v, other):
    """The rising shoulder of a bar is stuck to the preceding hook tip."""
    left, right = segments(u), segments(v)
    peers = reversed_lines(right)
    for i, t in enumerate(left):
        b, a = end(left[i - 1]), end(t)
        if t[0] != "L" or (b, a) not in peers or left[i - 1][0] != "Q":
            continue
        j = peers[b, a]
        s = left[i:] + left[:i]
        r = right[j:] + right[:j]
        if [x[0] for x in s[:3]] != ["L", "L", "L"] or r[1][0] != "Q":
            continue
        c, d = end(s[1]), end(s[2])
        flat = end(r[-2])
        if flat[1] != a[1] or flat[0] > a[0] - 60:
            continue
        if not 8 < b[0] - c[0] < 24 or abs(b[1] - c[1]) > 4 or abs(d[1] - c[1]) > 4:
            continue
        if not 22 < b[1] - a[1] < 70 or not 20 < c[0] - a[0] < 60:
            continue
        if min(dist(trace[-1], p) for p in (a, b, c)) > 20:
            continue
        if abs(other[-1][1] - a[1] + 15) > 8:
            continue
        new_u = from_edges(s[1:])
        new_v = from_edges([s[1], line_to(b), *r[1:]])
        ink_u, ink_v = poly(u), poly(v)
        if not equivalent(ink_u, ink_v, new_u, new_v):
            continue
        donor, receiver = poly(new_u), poly(new_v)
        area = ink_u.area - donor.area
        if area <= 0 or abs(area - (receiver.area - ink_v.area)) > 0.01:
            continue
        new_trace = stroke_end(trace, donor, (b, c), trim=1.75)
        if (
            new_trace
            and abs(trace[-1][0] - trace[-2][0]) < 0.1
            and c[0] + 1 < trace[-1][0] < b[0] - 1
        ):
            straight = new_trace[:-1] + [[trace[-1][0], new_trace[-1][1]]]
            if donor.covers(LineString(straight)):
                new_trace = straight
        if not within([new_u, new_v], [new_trace, other]):
            continue
        return (
            new_u,
            new_trace,
            new_v,
            other,
            dict(
                kind="下横斜肩",
                contact=[b, a],
                restored=[b, c],
                transfer=round(area, 4),
                trace_end=[trace[-1], new_trace[-1]],
                change_in_footprint=round(((donor | receiver) ^ (ink_u | ink_v)).area, 6),
            ),
        )


def fork(u, trace, v, other):
    """A long diagonal chord clips the side of the first stroke.

    The second contour holds two or more consecutive curves that continue
    the first contour down from the adjacent horizontal and into a corner.
    Only exchange curves when both original start and end positions survive.
    """
    left, right = segments(u), segments(v)
    peers = reversed_lines(right)
    for i, t in enumerate(left):
        a, b = end(left[i - 1]), end(t)
        if t[0] != "L" or (a, b) not in peers or left[i - 1][0] != "L":
            continue
        if not 110 < dist(a, b) < 220 or not 32 < b[0] - a[0] < 90 or b[1] <= a[1]:
            continue
        j = peers[a, b]
        s = left[i:] + left[:i]
        r = right[j:] + right[:j]
        if [x[0] for x in s[:5]] != ["L", "L", "Q", "Q", "L"]:
            continue
        if r[1][0] != "Q" or r[-1][0] != "Q":
            continue
        c = end(s[3])
        if not 0 < c[0] - a[0] < 32 or not 10 < c[1] - a[1] < 40 or dist(trace[0], c) > 34:
            continue
        if abs(end(s[-2])[0] - a[0]) > 0.001:
            continue
        if not all(end(x)[0] < end(y)[0] and end(x)[1] < end(y)[1] for x, y in zip(s[1:4], s[:3])):
            continue
        new_u = from_edges([line_to(c), *s[4:]])
        new_v = from_edges([*s[1:4], line_to(a), *r[1:]])
        ink_u, ink_v = poly(u), poly(v)
        if not equivalent(ink_u, ink_v, new_u, new_v):
            continue
        donor, receiver = poly(new_u), poly(new_v)
        area = ink_u.area - donor.area
        if area <= 0 or abs(area - (receiver.area - ink_v.area)) > 0.01:
            continue
        if not within([new_u, new_v], [trace, other]):
            continue
        return (
            new_u,
            trace,
            new_v,
            other,
            dict(
                kind="斜撇外沿原弧",
                contact=[a, b],
                restored=[a, c],
                transfer=round(area, 4),
                original_arcs=s[2:4],
                change_in_footprint=round(((donor | receiver) ^ (ink_u | ink_v)).area, 6),
            ),
        )
