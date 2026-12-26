"""Recover terminal ink on the adjoining contour. Shape and pen traces only."""

from math import ceil, dist

from shapely.geometry import LineString, Point

from songti.repair.contact import end, equivalent, from_edges, segments
from songti.repair.curves import revise, strings
from songti.repair.shapes import poly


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


def hook_cap(u, trace, v, shaft):
    """Restore a missing serif at the head of a vertical.

    The candidate must contain both curved sides of an incoming diagonal.
    A short reverse-directed horizontal may precede the serif's return arc.
    """
    if len(trace) < 4 or len(shaft) < 2:
        return
    if abs(shaft[1][0] - shaft[0][0]) > 12 or shaft[1][1] > shaft[0][1] - 30:
        return
    left, right = segments(u), segments(v)
    edges = {(end(right[j - 1]), end(s)): j for j, s in enumerate(right) if s[0] == "L"}
    for i, edge in enumerate(left):
        p, a = end(left[i - 1]), end(edge)
        if edge[0] != "L" or (a, p) not in edges or a[1] < p[1] + 10 or dist(shaft[0], a) > 64:
            continue
        j = edges[a, p]
        if right[j - 1][0] != "L" or left[(i + 1) % len(left)][0] != "Q":
            continue
        base = end(right[j - 2])
        down = end(right[(j + 1) % len(right)])
        if abs(down[0] - p[0]) > 0.01 or down[1] >= p[1] or abs(base[0] - p[0]) < 24:
            continue
        if not 0 < base[1] - a[1] < 0.35 * (a[0] - base[0]):
            continue
        rotated = left[i:] + left[:i]
        entering = tuple(map(float, rotated[1][1][:2]))
        if entering[0] <= a[0] + 10 or entering[1] <= a[1] + 4:
            continue
        for size in range(1, min(5, len(rotated) - 2)):
            borrowed = rotated[-size:]
            prior = rotated[-size - 1]
            if prior[0] != "Q" or borrowed[-1][0] != "Q":
                continue
            b = end(prior)
            ctrl = tuple(map(float, prior[1][:2]))
            if ctrl[0] < b[0] + 12 or ctrl[1] < b[1] + 4:
                continue
            if not 12 < b[0] - a[0] < 65 or not 0 <= a[1] - b[1] < 0.30 * (b[0] - a[0]):
                continue
            aperture = dist(a, b)
            if (
                max(dist(a, end(t)) for t in borrowed) > 2.25 * aperture
                or dist(trace[-1], a) > aperture * 2
            ):
                continue
            # The two exposed pieces of the original top must be collinear
            # to within the precision of the typeface's drawing coordinates.
            slope = (a[1] - base[1]) / (a[0] - base[0])
            error = abs(b[1] - a[1] - (b[0] - a[0]) * slope)
            if error > 2.5:
                continue
            points = [b] + list(map(end, borrowed))
            if any(q[1] > s[1] + 1 for s, q in zip(points, points[1:])):
                continue
            if any(t[0] != "Q" for t in borrowed[1:]):
                continue
            # Retain the cap's original quadratic controls in their order.
            new_u = from_edges(rotated[:-size])
            new_v = from_edges(right[:j] + [("L", strings(b)), *borrowed] + right[j + 1 :])
            old_u, old_v = poly(u), poly(v)
            if not equivalent(old_u, old_v, new_u, new_v):
                continue
            fresh, stem = poly(new_u), poly(new_v)
            if not stem.covers(LineString(shaft)):
                continue
            new_trace = stroke_end(trace, fresh, (a, b))
            if not new_trace:
                continue
            area = old_u.area - fresh.area
            if area <= 0 or abs(area - (stem.area - old_v.area)) > 0.01:
                continue
            return (
                new_u,
                new_trace,
                new_v,
                dict(
                    kind="竖笔顶肩的原弧",
                    shoulder=points,
                    support=base,
                    contact=[a, b],
                    slope_error=round(error, 4),
                    curves=sum(t[0] == "Q" for t in borrowed),
                    transfer=round(area, 4),
                    trace_end=[trace[-1], new_trace[-1]],
                    change_in_footprint=round(((fresh | stem) ^ (old_u | old_v)).area, 6),
                ),
            )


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


def reversed_lines(edges):
    return {(end(r), end(edges[j - 1])): j for j, r in enumerate(edges) if r[0] == "L"}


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


def on_top(u, trace, v, other):
    """A descending stroke's terminal triangle is wholly hidden inside a bar."""
    if trace[-1][0] >= trace[-2][0] or trace[-1][1] >= trace[-2][1]:
        return
    if other[1][0] < other[0][0] + 20 or abs(other[1][1] - other[0][1]) > 3:
        return
    left, right = segments(u), segments(v)
    anchors = set(end(x) for x in right)
    for i, t in enumerate(left):
        a, b = end(left[i - 1]), end(t)
        if t[0] != "L" or a not in anchors or b not in anchors:
            continue
        if not 15 < a[1] - b[1] < 43 or not 18 < a[0] - b[0] < 55 or dist(trace[-1], b) > 14:
            continue
        s = left[i:] + left[:i]
        if s[-1][0] != "Q":
            continue
        for n in range(1, 3):
            c = end(s[n])
            if c not in anchors or a[1] != c[1] or s[n + 1][0] not in ("L", "Q"):
                continue
            if not 22 < a[0] - c[0] < 42 or end(s[n + 1])[1] < c[1] + 22:
                continue
            if any(x[0] != "L" or end(x)[1] > a[1] for x in s[: n + 1]):
                continue
            new_u = from_edges([line_to(c), *s[n + 1 :]])
            ink_u, ink_v = poly(u), poly(v)
            if not equivalent(ink_u, ink_v, new_u, v):
                continue
            donor = poly(new_u)
            area = ink_u.area - donor.area
            if area <= 0 or (ink_u - donor).difference(ink_v).area > 0.001:
                continue
            new_trace = stroke_end(trace, donor, (a, c), trim=0.45)
            if not within([new_u, v], [new_trace, other]):
                continue
            return (
                new_u,
                new_trace,
                v,
                other,
                dict(
                    kind="斜收笔止于横上沿",
                    contact=[a, b, c],
                    duplicate_removed=round(area, 4),
                    trace_end=[trace[-1], new_trace[-1]],
                    change_in_footprint=round(((donor | ink_v) ^ (ink_u | ink_v)).area, 6),
                ),
            )


def restore_fork(paths, traces, shapes):
    """A single triangular detour borders two cut-off heads.

    Identify an uninterrupted right-to-left lower edge at both ends of
    the detour. The shared bottom vertex must lie on the left side of an
    independent vertical and also on a left-falling curve. The projection
    of the stem side onto the bar resolves the three-way intersection.
    """
    paths_by_side = {}
    for j, path in enumerate(paths):
        if " M " in path:
            continue
        edges = segments(path)
        for chord, pos in reversed_lines(edges).items():
            paths_by_side.setdefault(chord, []).append((j, edges[pos:] + edges[:pos]))
    for i, path in enumerate(paths):
        if " M " in path:
            continue
        edges = segments(path)
        for m, s in enumerate(edges):
            c = edges[m:] + edges[:m]
            if any(t[0] != "L" for t in (c[-1], *c[:3])):
                continue
            p, a, low, b, d = map(end, (c[-2], c[-1], c[0], c[1], c[2]))
            if not p[1] == a[1] == b[1] == d[1] or not p[0] > a[0] > low[0] > b[0] > d[0]:
                continue
            if (
                not 32 < a[1] - low[1] < 90
                or not 33 < a[0] - low[0] < 98
                or not 25 < low[0] - b[0] < 80
            ):
                continue
            sx, sy = low[0], a[1]
            if p[0] - a[0] < 90 or b[0] - d[0] < 90:
                continue
            stem = paths_by_side.get((a, low), [])
            arc = paths_by_side.get((low, b), [])
            if len(stem) != 1 or len(arc) != 1:
                continue
            j, r = stem[0]
            k, t = arc[0]
            if len({i, j, k}) != 3 or r[-1][0] != "L" or r[1][0] != "L":
                continue
            if not (t[1][0] == t[-1][0] == "Q" and end(t[1])[0] < low[0] and end(t[-2])[0] < b[0]):
                continue
            if end(r[-2])[0] != sx or end(r[1])[0] != a[0] or end(r[-2])[1] > low[1] - 35:
                continue
            if any(dist(traces[z][0], low) > 69 for z in (j, k)):
                continue
            center = (sx, sy)
            new_paths = [
                from_edges(c[1:]),
                from_edges([line_to(center), *r]),
                from_edges([line_to(center), *t]),
            ]
            new_shapes = list(map(poly, new_paths))
            line = traces[i]
            candidates = [
                h
                for h, (x, y) in enumerate(line)
                if b[0] - 12 < x < a[0] + 12 and sy - 8 < y < sy + 35
            ]
            if not candidates or not 1 <= min(candidates) <= max(candidates) < len(line) - 1:
                continue
            before, after = line[min(candidates) - 1], line[max(candidates) + 1]
            if abs(before[1] - after[1]) > 1 or before[0] >= b[0] or after[0] <= a[0]:
                continue
            straight = [
                [x, before[1]] if h in candidates else [x, y] for h, (x, y) in enumerate(line)
            ]
            head = [round((sx + a[0]) / 2), round(sy - 2)]
            approach = [round((b[0] + sx) / 2), round(sy - 2)]
            new_lines = [
                straight,
                reroute(traces[j], head, new_shapes[1], 26),
                reroute(traces[k], approach, new_shapes[2], 30),
            ]
            if not within(new_paths, new_lines):
                continue
            old_union = shapes[i] | shapes[j] | shapes[k]
            new_union = new_shapes[0] | new_shapes[1] | new_shapes[2]
            error = (old_union ^ new_union).area
            delta = [
                round(shape.area - shapes[z].area, 5) for z, shape in zip((i, j, k), new_shapes)
            ]
            if error > 0.001 or abs(sum(delta)) > 0.001 or delta[1] < 100 or delta[2] < 100:
                continue
            info = dict(
                kind="两笔顶端与横带共用交点",
                strokes=[i + 1, j + 1, k + 1],
                contact=[a, low, b],
                support=[p, d],
                projected=center,
                transfer=delta,
                trace_head=[[traces[j][0], head], [traces[k][0], approach]],
                trace_deviation=max(abs(line[h][1] - before[1]) for h in candidates),
                change_in_footprint=round(error, 6),
            )
            for z, outline, new_path, new_line in zip((i, j, k), new_shapes, new_paths, new_lines):
                paths[z], traces[z], shapes[z] = new_path, new_line, outline
            return info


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


def rebuild(g, raw):
    out, orig = revise(g, raw, [])
    paths, lines = out["strokes"], out["medians"]
    notes = [dict(strokes=[i], kind="复原文津字形", **info) for i, info in orig.items()]
    shapes = list(map(poly, paths))
    for _ in range(len(paths)):
        proposal = restore_fork(paths, lines, shapes)
        if not proposal:
            break
        notes.append(proposal)
    for i, line in enumerate(lines):
        for j, other in enumerate(shapes):
            if i == j or not shapes[i].intersects(other):
                continue
            if " M " in paths[i] or " M " in paths[j]:
                continue
            proposal = hook_cap(paths[i], lines[i], paths[j], lines[j])
            if proposal:
                paths[i], lines[i], paths[j], info = proposal
                notes.append(dict(strokes=[i + 1, j + 1], **info))
                shapes[i], shapes[j] = poly(paths[i]), poly(paths[j])
            for method in (lobe, wing, fork, foot, shoulder, on_top):
                choice = method(paths[i], lines[i], paths[j], lines[j])
                if choice:
                    paths[i], lines[i], paths[j], lines[j], info = choice
                    notes.append(dict(strokes=[i + 1, j + 1], **info))
                    shapes[i], shapes[j] = poly(paths[i]), poly(paths[j])
                    break
    for i, line in enumerate(lines):
        for j, other in enumerate(shapes):
            if i == j or not shapes[i].intersects(other) or " M " in paths[i] + paths[j]:
                continue
            option = foot_tip(paths[i], line, paths[j], lines[j])
            if option:
                paths[i], lines[i], paths[j], lines[j], info = option
                notes.append(dict(strokes=[i + 1, j + 1], **info))
                shapes[i], shapes[j] = poly(paths[i]), poly(paths[j])
                break
    return out, notes
