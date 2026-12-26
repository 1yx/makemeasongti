"""Rejoin the exposed sides of an actual stroke through a junction.

The generator has no target labels, verdicts, stroke indices, or characters.
It works in original typeface coordinates. A carrier edge must connect two
actual ink vertices and have a consistent tangent on its two sides. Restore
only a small section of the other stroke bounded by both vertices.
"""

from copy import deepcopy
from math import dist

from shapely.geometry import LineString, Point

from songti.repair.curves import revise
from songti.repair.edges import (
    coord,
    end,
    equivalent,
    from_edges,
    line_to,
    reroute,
    segments,
    stroke_end,
    within,
)
from songti.repair.shapes import poly


def vertices(raw):
    return set(
        coord(end(e)) for loop in raw.split("M")[1:] for e in segments("M " + loop.strip(" Z"))
    )


def between(p, a, b):
    n = dist(a, b)
    if n <= 0.01:
        return False
    return min(dist(p, a), dist(p, b)) > 0.012 and dist(p, a) + dist(p, b) < n + 0.00001


def split_at(edges, points):
    """Insert vertices that lie on a straight edge of this contour."""
    result = []
    for j, t in enumerate(edges):
        if t[0] == "L":
            a, b = end(edges[j - 1]), end(t)
            for p in sorted([p for p in points if between(p, a, b)], key=lambda v: dist(a, v)):
                result.append(line_to(p))
        result.append(t)
    return result


def direction(a, b):
    n = max(dist(a, b), 0.001)
    return ((b[0] - a[0]) / n, (b[1] - a[1]) / n)


def agreement(a, b):
    return sum(x * y for x, y in zip(a, b))


def bridges(edges, raw):
    """Locate directly supported tangents on the two sides of a junction."""
    for i, edge in enumerate(edges):
        if edge[0] != "L" or coord(end(edges[i - 1])) not in raw or coord(end(edge)) not in raw:
            continue
        a, b = end(edges[i - 1]), end(edge)
        w = dist(a, b)
        if not 10 < w < 115:
            continue
        prior = (
            end(edges[i - 2])
            if edges[i - 1][0] == "L"
            else tuple(map(float, edges[i - 1][1][-4:-2]))
        )
        after = edges[(i + 1) % len(edges)]
        following = tuple(map(float, after[1][:2]))
        if min(dist(prior, a), dist(b, following)) < 4:
            continue
        uv = direction(a, b)
        first = agreement(direction(prior, a), uv)
        second = agreement(direction(b, following), uv)
        if min(first, second) < 0.946:
            continue
        yield a, b, [prior, following], [round(first, 5), round(second, 5)]


def adjust(trace, outline, a, b):
    """Resolve only a head or tail projecting beyond a restored cap."""
    mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
    if min(dist(trace[0], (mx, my)), dist(trace[-1], (mx, my))) > max(dist(a, b) * 0.48, 32):
        return
    reverse = dist(trace[0], (mx, my)) < dist(trace[-1], (mx, my))
    tail = trace[::-1] if reverse else trace
    p, q = tail[-2:]
    if outline.covers(LineString(trace)) and outline.boundary.distance(Point(q)) > 0.9:
        return trace
    fixed = None
    if p[0] == q[0] and abs(a[0] - b[0]) > 15:
        y = a[1] + (b[1] - a[1]) * (q[0] - a[0]) / (b[0] - a[0])
        point = [q[0], round(y + 2 * (1 if p[1] > q[1] else -1))]
        head = reroute(tail[::-1], point, outline, 18)
        if head:
            fixed = head[::-1]
    if not fixed:
        fixed = stroke_end(tail, outline, (a, b), trim=0.5)
    if not fixed:
        return
    return fixed[::-1] if reverse else fixed


def upright_return(run, n):
    """A straight vertical is partly flattened along the neighboring side."""
    a = end(run[-1])
    b = end(run[n])
    if run[-1][0] != "L" or run[n + 1][0] != "L":
        return False
    if end(run[-2])[0] != a[0] or end(run[n + 1])[0] != b[0]:
        return False
    if min(dist(end(run[-2]), a), dist(end(run[n + 1]), b)) < 3:
        return False
    if not 33 < abs(a[0] - b[0]) < 86 or not 15 < abs(a[1] - b[1]) < 92:
        return False
    return any(end(run[h - 1])[1] == end(run[h])[1] for h in range(1, n + 1))


def cap(path, trace, carrier, anchors):
    run = segments(path)
    old = poly(path)
    for a, b, support, tangents in anchors:
        if old.boundary.distance(Point(a)) > 0.001 or old.boundary.distance(Point(b)) > 0.001:
            continue
        edges = split_at(run, (a, b))
        index = {coord(end(e)): i for i, e in enumerate(edges)}
        if not {coord(a), coord(b)} <= set(index):
            continue
        i = index[coord(b)] + 1
        f = edges[i:] + edges[:i]
        n = next(j for j, e in enumerate(f) if coord(end(e)) == coord(a))
        if not 1 <= n <= 5 or n + 2 >= len(f) or any(t[0] != "L" for t in f[: n + 1]):
            continue
        w = dist(a, b)
        if w >= 34 and not upright_return(f, n):
            continue
        if w < 34 and max(dist(b, end(t)) for t in f[:n]) > 1.7 * w:
            continue
        if max(LineString([a, b]).distance(Point(end(t))) for t in f[:n]) > 22:
            continue
        new = from_edges([line_to(a), *f[n + 1 :]])
        if not equivalent(old, poly(carrier), new, carrier):
            continue
        shape = poly(new)
        if old.area - shape.area < 3 or (shape - old).area > 0.0001:
            continue
        if (old - shape).difference(poly(carrier)).area > 0.0001:
            continue
        fresh = adjust(trace, shape, a, b)
        if not fresh or not within([new], [fresh]):
            continue
        return (
            new,
            fresh,
            dict(
                kind="竖边与邻笔交面" if w >= 34 else "端点回到邻笔原墨切线",
                anchors=[a, b],
                support=support,
                alignment=tangents,
                former_edge=list(map(end, f[:n])),
                recovered_area=round(old.area - shape.area, 4),
                traces=[[trace[0], trace[-1]], [fresh[0], fresh[-1]]],
                changed_footprint=round(((old | poly(carrier)) ^ (shape | poly(carrier))).area, 5),
            ),
        )


def supported_chords(donor, neighbor, ink):
    """Straight shared runs. Collinear subdivisions do not break a side."""
    tips = set(end(t) for t in donor)
    other = set(end(t) for t in neighbor)
    shared = tips & other
    for first, edge in enumerate(neighbor):
        if edge[0] != "L":
            continue
        a = end(neighbor[first - 1])
        if a not in shared:
            continue
        for offset in range(min(len(neighbor) - 1, 8)):
            e = neighbor[(first + offset) % len(neighbor)]
            if e[0] != "L":
                break
            b = end(e)
            if b not in shared or dist(a, b) < 11 or dist(a, b) > 121:
                continue
            walk = [end(neighbor[(first + h) % len(neighbor)]) for h in range(offset)]
            if any(not between(p, a, b) for p in walk):
                break
            count = sum(coord(t) in ink for t in (a, b))
            if count:
                yield a, b, count
    # One contact can lie inside a long horizontal without a control node.
    for i, t in enumerate(donor):
        a = end(t)
        if a in shared:
            continue
        for n in range(1, min(6, len(donor))):
            for x, y in ((a, end(donor[(i + n) % len(donor)])), (end(donor[i - n]), a)):
                if (
                    x == y
                    or not 14 < dist(x, y) < 48
                    or min(abs(x[0] - y[0]), abs(x[1] - y[1])) > 0.001
                ):
                    continue
                p = y if a == x else x
                if p not in shared or coord(p) not in ink:
                    continue
                if any(
                    t[0] == "L"
                    and p in (end(neighbor[j - 1]), end(t))
                    and between(a, end(neighbor[j - 1]), end(t))
                    for j, t in enumerate(neighbor)
                ):
                    yield y, x, 1


def straight_section(s, n):
    p, a, b, q = map(end, (s[-2], s[-1], s[n], s[n + 1]))
    if s[-1][0] != "L" or s[n + 1][0] != "L":
        return
    for index, name in enumerate(("竖", "横")):
        if p[index] != a[index] or q[index] != b[index]:
            continue
        if (p[1 - index] - a[1 - index]) * (q[1 - index] - b[1 - index]) <= 0:
            continue
        if not 23 <= abs(a[index] - b[index]) <= 86 or min(dist(p, a), dist(q, b)) < 4:
            continue
        if abs(a[1 - index] - b[1 - index]) > max(100, abs(a[index] - b[index]) * 1.8):
            continue
        return name


def guided(trace, shape, a, b, axis):
    if not axis:
        return adjust(trace, shape, a, b)
    direction_index = 0 if axis == "竖" else 1
    center = tuple((x + y) / 2 for x, y in zip(a, b))
    starts = dist(trace[0], center) < dist(trace[-1], center)
    ordered = trace if starts else trace[::-1]
    if dist(ordered[0], center) > 58:
        return
    if shape.covers(LineString(trace)) and shape.boundary.distance(Point(ordered[0])) > 0.85:
        return trace
    point = list(map(round, center))
    idx = 1 - direction_index
    point[idx] += 2 if ordered[1][idx] > center[idx] else -2
    route = reroute(ordered, point, shape, 20)
    if not route:
        return
    return route if starts else route[::-1]


def overlap_cap(path, trace, carrier, anchors):
    """Remove small angular tips only when a supported edge already occupies them."""
    edges = segments(path)
    index = {end(t): (i + 1) % len(edges) for i, t in enumerate(edges)}
    old = poly(path)
    base = poly(carrier)
    for a, b, count in anchors:
        i = index[b]
        n = (index[a] - i - 1) % len(edges)
        if not 1 <= n <= 6 or n + 2 >= len(edges):
            continue
        s = edges[i:] + edges[:i]
        if any(t[0] != "L" for t in s[: n + 1]):
            continue
        axis = straight_section(s, n)
        # A true crossing must not become a long pointed wedge at the
        # start of a horizontal. Its sides should reach a short end face.
        if axis == "横" and abs(a[0] - b[0]) > abs(a[1] - b[1]) * 0.85:
            continue
        w = dist(a, b)
        crest = max(LineString([a, b]).distance(Point(end(t))) for t in s[:n])
        if not 4 < crest < 47:
            continue
        covering = LineString(trace)
        tip = min(dist(c, which) for c in (a, b) for which in (trace[0], trace[-1])) < w + 23
        flat = min(abs(a[0] - b[0]), abs(a[1] - b[1])) < 0.01
        kind = None
        if axis and tip and count == 2:
            kind = axis + "笔端面接回相邻斜肩" if not flat else axis + "笔端面止于邻边"
        elif flat and w < 56 and tip and crest < 19:
            kind = "短笔头落在横竖边上"
        elif (
            count == 2
            and tip
            and 28 < w < 72
            and 6 < crest < 27
            and s[-1][0] == "L"
            and (
                (n >= 3 and end(s[-2])[0] == b[0])
                or (n <= 2 and w < 43 and end(s[-2])[1] < b[1] - 23)
            )
            and abs(a[0] - b[0]) > 24
            and abs(a[1] - b[1]) < 27
        ):
            kind = "斜笔交口上方的残角"
        elif (
            count == 2
            and 48 < w < 97
            and tip
            and s[-1][0] == s[n + 1][0] == "Q"
            and n >= 2
            and 6 < crest < 26
            and dist(trace[0], b) < 52
            and dist(trace[0], a) < 57
        ):
            kind = "斜撇头角归回原墨侧边"
        elif count == 2 and w < 96 and crest < 21 and covering.distance(LineString([a, b])) < 38:
            p = end(s[-2]) if s[-1][0] == "L" else tuple(map(float, s[-1][1][-4:-2]))
            q = tuple(map(float, s[n + 1][1][:2]))
            alignment = [
                agreement(direction(p, b), direction(b, a)),
                agreement(direction(b, a), direction(a, q)),
            ]
            if max(alignment) > 0.93 and min(alignment) > 0.22:
                kind = "内缘接回相邻墨迹"
        if not kind:
            continue
        new = from_edges([line_to(a), *s[n + 1 :]])
        if not equivalent(old, base, new, carrier):
            continue
        shape = poly(new)
        if (
            old.area - shape.area < 4
            or (shape - old).area > 0.0001
            or (old - shape).difference(base).area > 0.0001
        ):
            continue
        if shape.covers(covering) and not axis:
            fresh = trace
        else:
            fresh = guided(trace, shape, a, b, axis)
        if not fresh or not within([new], [fresh]):
            continue
        yield (
            new,
            fresh,
            dict(
                kind=kind,
                anchors=[a, b],
                ink_vertices=count,
                former_edge=list(map(end, s[:n])),
                recovered_area=round(old.area - shape.area, 5),
                crest=round(crest, 4),
                traces=[[trace[0], trace[-1]], [fresh[0], fresh[-1]]],
                changed_footprint=round(((old | base) ^ (shape | base)).area, 6),
            ),
        )


def additional(paths, traces, shapes, changed, events, ink):
    for j, carrier in enumerate(paths):
        if " M " in carrier:
            continue
        sides = segments(carrier)
        for i, path in enumerate(paths):
            if i == j or " M " in path or not shapes[i].intersects(shapes[j]):
                continue
            anchors = supported_chords(segments(path), sides, ink)
            option = next(overlap_cap(path, traces[i], carrier, anchors), None)
            if not option:
                continue
            paths[i], traces[i], info = option
            shapes[i] = poly(paths[i])
            changed.add(i)
            events.append(dict(strokes=[i + 1, j + 1], **info))


def frame_seam(u, trace, v, other, ink):
    """Keep both sides of a frame contact on their original oblique face."""
    stem = segments(v)
    for j, s in enumerate(stem):
        b = end(s)
        if coord(b) not in ink:
            continue
        r = stem[j:] + stem[:j]
        if r[0][0] != "L":
            continue
        for size in range(1, min(6, len(r) - 2)):
            a = end(r[size])
            if r[size][0] != "L":
                break
            if not 24 < b[1] - a[1] < 36 or not 3 < b[0] - a[0] < 17 or coord(a) not in ink:
                continue
            if end(r[size + 1])[0] != a[0] or end(r[size + 1])[1] > a[1] - 14:
                continue
            if end(r[-1])[0] >= b[0] - 6 or end(r[-1])[1] < b[1]:
                continue
            edges = split_at(segments(u), [a, b])
            positions = {coord(end(t)): i for i, t in enumerate(edges)}
            if not {coord(a), coord(b)} <= set(positions):
                continue
            ix = (positions[coord(a)] + 1) % len(edges)
            f = edges[ix:] + edges[:ix]
            n = (positions[coord(b)] - ix) % len(edges)
            if not 1 <= n <= 6 or n + 2 >= len(edges) or any(t[0] != "L" for t in f[: n + 1]):
                continue
            if f[n + 1][0] != "L" or f[-1][0] != "L":
                continue
            if end(f[-2])[1] != a[1] or end(f[n + 1])[1] != b[1]:
                continue
            if min(end(f[-2])[0] - a[0], end(f[n + 1])[0] - b[0]) < 49:
                continue
            if min(dist(trace[0], a), dist(trace[0], b)) > 38 or trace[1][0] <= trace[0][0] + 23:
                continue
            new_u = from_edges([line_to(b), *f[n + 1 :]])
            keep = r[size + 1 :]
            if (
                keep[-1][0] == "L"
                and end(keep[-1])[1] == b[1]
                and end(keep[-1])[0] == a[0]
                and end(keep[-2])[0] == a[0]
                and b[1] < end(keep[-2])[1] < b[1] + 10
            ):
                keep = keep[:-1]
            new_v = from_edges([r[0], line_to(a), *keep]) if size > 1 else v
            old, orig = poly(u), poly(v)
            if not equivalent(old, orig, new_u, new_v):
                continue
            updated = poly(new_u)
            restored = poly(new_v)
            new_line = reroute(
                trace, [round((a[0] + b[0]) / 2 + 2), round((a[1] + b[1]) / 2)], updated, 18
            )
            if not new_line or not within([new_u, new_v], [new_line, other]):
                continue
            return (
                new_u,
                new_line,
                new_v,
                other,
                dict(
                    kind="框左上斜接面",
                    contacts=[a, b],
                    before=[list(map(end, f[:n])), list(map(end, r[1:size]))],
                    trace_head=[trace[0], new_line[0]],
                    changed_footprint=round(((updated | restored) ^ (old | orig)).area, 6),
                ),
            )


def stitch_frames(paths, traces, shapes, changed, events, ink):
    for i, path in enumerate(paths):
        line = traces[i]
        if abs(line[1][1] - line[0][1]) > 3 or line[1][0] <= line[0][0]:
            continue
        for j, other in enumerate(paths):
            if i == j or " M " in path + other or not shapes[i].intersects(shapes[j]):
                continue
            result = frame_seam(path, line, other, traces[j], ink)
            if result:
                p, t, q, v, note = result
                if q != other:
                    changed.add(j)
                changed.add(i)
                paths[i], traces[i], paths[j], traces[j] = p, t, q, v
                shapes[i], shapes[j] = poly(p), poly(q)
                events.append(dict(strokes=[i + 1, j + 1], **note))
                break


def rebuild(g, raw):
    from songti.repair.corners import rebuild_pairs

    clean, cleanup = revise(g, raw, [])
    ink = vertices(raw)
    old = deepcopy(g)
    paths, traces = clean["strokes"], clean["medians"]
    shapes = [poly(p) for p in paths]
    events = []
    changed = set()
    for j, carrier in enumerate(paths):
        if " M " in carrier:
            continue
        anchors = list(bridges(segments(carrier), ink))
        if not anchors:
            continue
        for i, path in enumerate(paths):
            if i == j or " M " in path or not shapes[i].intersects(shapes[j]):
                continue
            trial = cap(path, traces[i], carrier, anchors)
            if not trial:
                continue
            paths[i], traces[i], info = trial
            shapes[i] = poly(paths[i])
            changed.add(i)
            events.append(dict(strokes=[i + 1, j + 1], **info))
    stitch_frames(paths, traces, shapes, changed, events, ink)
    additional(paths, traces, shapes, changed, events, ink)
    rebuild_pairs(paths, traces, shapes, changed, events, ink)
    for i in sorted(changed):
        old["strokes"][i] = paths[i]
        old["medians"][i] = traces[i]
        if i + 1 in cleanup:
            events.append(dict(strokes=[i + 1], kind="复原文津字形", **cleanup[i + 1]))
    return old, events
