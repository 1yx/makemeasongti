"""Recover adjoining stroke endpoints from the typeface's exposed corners.

The operations use actual adjoining pieces. They never read the reference
character, the assigned review list, or final verdicts.
"""

from copy import deepcopy
from math import dist

from shapely.geometry import LineString, Point

from songti.repair.boundary import adjust, split_at, vertices
from songti.repair.curves import revise
from songti.repair.edges import coord, end, from_edges, line_to, reroute, segments, within
from songti.repair.necks import gap_ranges
from songti.repair.shapes import overlaps_third, poly


def terminal(trace, shape, a, b):
    if (
        shape.covers(LineString(trace))
        and min(shape.boundary.distance(Point(t)) for t in (trace[0], trace[-1])) > 0.8
    ):
        return trace
    head = trace[0]
    if (
        abs(head[1] - trace[1][1]) < 2
        and a[1] != b[1]
        and min(a[1], b[1]) < head[1] < max(a[1], b[1])
    ):
        x = b[0] + (a[0] - b[0]) * (head[1] - b[1]) / (a[1] - b[1])
        if abs(x - head[0]) < 31:
            new = [[round(x + 2), head[1]]] + trace[1:]
            if shape.covers(LineString(new)):
                return new
    return adjust(trace, shape, a, b)


def exposed_seams(i, paths, traces, shapes, nodes, arcs):
    """An adjoining side already marks the chord between two ink nodes."""
    a_path = paths[i]
    if " M " in a_path:
        return
    first = split_at(segments(a_path), nodes)
    for a, b, f, n in gap_ranges(first, nodes):
        if not 7 < dist(a, b) < 76 or n > 12 or not all(e[0] == "L" for e in f[: n + 1]):
            continue
        seam = LineString((a, b))
        depth = max(seam.distance(Point(end(e))) for e in f[:n])
        bead = n == 1 and f[-1][0] == "Q" and f[n + 1][0] == "Q" and depth < 46
        if depth < 2 or (not bead and (depth > 32 or depth > dist(a, b) * 0.9)):
            continue
        line = traces[i]
        if seam.distance(LineString(line)) > 44:
            continue
        for j, other in enumerate(paths):
            if i == j or not shapes[j].intersects(shapes[i]) or " M " in other:
                continue
            if max(shapes[j].boundary.distance(Point(x)) for x in (a, b)) > 0.001:
                continue
            second = split_at(segments(other), nodes)
            for z, edge in enumerate(second):
                if end(edge) != b:
                    continue
                h = second[z + 1 :] + second[: z + 1]
                step = next((t for t, e in enumerate(h) if coord(end(e)) in nodes), None)
                if step is None or end(h[step]) != a or not all(e[0] == "L" for e in h[: step + 1]):
                    continue
                spread = max([seam.distance(Point(end(e))) for e in h[:step]] + [0])
                if spread > 1:
                    continue
                u = from_edges(f[n:])
                v = other if step == 0 else from_edges(h[step:])
                left, right = poly(u), poly(v)
                if shapes[i].area - left.area < 16:
                    continue
                delta = (shapes[i] | shapes[j]) ^ (left | right)
                # A covered portion of the visible incoming straight edge
                # may be kept as several old chords. Restore the source
                # line only if these fragments disappear into the junction.
                if delta.area > 0.001 and step == 0:
                    before = next(
                        (s for s in range(2, min(len(h) - 1, 7)) if coord(end(h[-s])) in nodes),
                        None,
                    )
                    if before and (end(h[-before]), b) in arcs["lines"]:
                        restored = from_edges([*h[: 1 - before], line_to(b)])
                        candidate = poly(restored)
                        if ((left | candidate) ^ (shapes[i] | shapes[j])).area < 0.001:
                            v, right = restored, candidate
                            delta = (shapes[i] | shapes[j]) ^ (left | right)
                if delta.area > 0.001:
                    continue
                # The opposite side identifies the seam only when these
                # two ends account for the whole change on their own.
                exchange = (shapes[i] ^ left) | (shapes[j] ^ right)
                if overlaps_third(shapes, i, j, exchange):
                    continue
                new = terminal(line, left, a, b)
                if not new or not within([u, v], [new, traces[j]]):
                    continue
                patch = {i: (u, new)}
                if v != other:
                    patch[j] = (v, traces[j])
                return patch, dict(
                    kind="按相邻原边消除端面折角",
                    strokes=[i + 1, j + 1],
                    contacts=[a, b],
                    traced_support=round(spread, 5),
                    former_bend=round(depth, 5),
                    recovered_area=round(shapes[i].area - left.area, 4),
                    before=list(map(end, f[:n])),
                    trace_ends=[[line[0], line[-1]], [new[0], new[-1]]],
                    changed_footprint=round(delta.area, 5),
                )


def exposed_arcs(raw):
    items = []
    lines = set()
    for part in raw.split("M")[1:]:
        loop = segments("M " + part.strip(" Z"))
        for n, edge in enumerate(loop):
            if edge[0] == "Q":
                items.append((end(loop[n - 1]), end(edge), edge))
            elif edge[0] == "L":
                lines.add((end(loop[n - 1]), end(edge)))
    return {"curves": items, "lines": lines}


def complete_downward_terminal(line, shape, a, b):
    """A short descending mark can be truncated before a shared terminal."""
    if not line or len(line) < 3 or a[1] < b[1] + 27 or line[-1][1] >= line[-2][1]:
        return line
    xmin, bottom, xmax, top = shape.bounds
    if top - bottom > 185 or not 1.2 * (xmax - xmin) < top - bottom < 3.5 * (xmax - xmin):
        return line
    if abs(b[1] - bottom) > 1 or line[-1][1] - bottom < 24:
        return line
    terminal = LineString([(xmin - 2, line[-1][1]), (xmax + 2, line[-1][1])]) & shape
    if terminal.geom_type != "LineString" or terminal.length > line[-1][1] - bottom:
        return line
    if line[-1][0] < line[0][0] or not b[1] < line[-1][1] < a[1]:
        return line
    selected = [t for t in line if t[1] >= a[1] + 4]
    if len(selected) < 2:
        return line
    stop = round(bottom + max(5, 0.08 * (xmax - xmin)))
    start = selected[-1][1]
    count = max(2, round((start - stop) / 24))
    for step in range(1, count + 1):
        y = round(start + (stop - start) * step / count)
        sec = LineString([(xmin - 2, y), (xmax + 2, y)]) & shape
        if sec.geom_type != "LineString" or sec.length < 7:
            return line
        selected.append([round(sec.centroid.x), y])
    if shape.covers(LineString(selected)):
        return selected
    return line


def reunite_arc(i, paths, traces, shapes, nodes, arcs):
    """Return both pieces of an exterior quadratic to one adjoining stroke."""
    first = segments(paths[i])
    for a, b, f, n in gap_ranges(first, nodes):
        if n > 12 or not 14 < dist(a, b) < 110:
            continue
        for p, d, curve in arcs["curves"]:
            if p != a or d == b:
                continue
            # A recovery requires the borrowed pieces to lie close to the
            # visible end. Never bridge two entire strokes that cross.
            if max(dist(a, end(t)) for t in f[:n]) > dist(a, b) + 13:
                continue
            for j, target in enumerate(paths):
                if i == j or not shapes[j].intersects(shapes[i]):
                    continue
                for z, q, r, m in gap_ranges(segments(target), nodes):
                    if z != b or q not in (a, d):
                        continue
                    if q == a:
                        m = next(
                            (s for s in range(m + 1, len(r)) if coord(end(r[s])) in nodes), None
                        )
                    if m is None or m > 16 or r[m][0] != "Q" or end(r[m]) != d:
                        continue
                    if dist(end(r[m - 1]), a) > 10:
                        continue
                    u = from_edges([line_to(b), *f[n + 1 :]])
                    v = from_edges([line_to(a), curve, *r[m + 1 :]])
                    x, y = poly(u), poly(v)
                    delta = (x | y) ^ (shapes[i] | shapes[j])
                    if delta.area > 1.5 or shapes[i].area - x.area < 3:
                        continue
                    before_control = tuple(map(float, r[m][1][:2]))
                    after_control = tuple(map(float, curve[1][:2]))
                    if dist(before_control, after_control) > 6:
                        continue
                    line = complete_downward_terminal(terminal(traces[i], x, a, b), x, a, b)
                    other = terminal(traces[j], y, a, b)
                    if not line or not other or not within([u, v], [line, other]):
                        continue
                    return {i: (u, line), j: (v, other)}, dict(
                        kind="把交口两侧分段的原弧还给连续一笔",
                        strokes=[i + 1, j + 1],
                        contacts=[a, b, d],
                        transfer_arc=curve,
                        recovered_area=round(shapes[i].area - x.area, 5),
                        changed_footprint=round(delta.area, 6),
                        trace_ends=[[traces[i][0], traces[i][-1]], [line[0], line[-1]]],
                    )


def ordered_shoulder(i, paths, traces, shapes, nodes, arcs):
    """Recover the two faces of a downstroke between opposite slants.

    A continuous font edge exits on one slant and then the exposed rise
    of a second one. The intermediary descending stem needs the sloping
    shoulder between the curved return and that rise.
    """
    line = traces[i]
    if line[0][0] < line[-1][0] + 96 or line[0][1] < line[-1][1] + 12:
        return
    main = segments(paths[i])
    for a, b, f, n in gap_ranges(main, nodes):
        if not (28 < a[0] - b[0] < 78 and 15 < b[1] - a[1] < 48 and dist(b, line[-1]) < 37):
            continue
        r = f[n + 1 :] + f[: n + 1]
        m = next((t for t, e in enumerate(r[:-3]) if coord(end(e)) in nodes), None)
        if not m or r[m + 1][0] != "Q" or r[m + 2][0] != "L":
            continue
        c, d, e = map(end, r[m : m + 3])
        if (
            (c, d, r[m + 1]) not in arcs["curves"]
            or (d, e) not in arcs["lines"]
            or not (d[0] < a[0] < e[0] and 8 < e[0] - a[0] < 34 and 21 < e[1] - a[1] < 40)
        ):
            continue
        if not (0 < c[0] - d[0] < 15 and b[0] < d[0] and b[1] < d[1] and e[1] < d[1]):
            continue
        for j, stem in enumerate(paths):
            if i == j or not shapes[j].intersects(shapes[i]):
                continue
            for p, q, h, z in gap_ranges(segments(stem), nodes):
                if p != b or q != a or not (end(h[-2])[0] == p[0] and end(h[z + 1])[0] == q[0]):
                    continue
                if end(h[-2])[1] >= p[1] or end(h[z + 1])[1] >= q[1]:
                    continue
                for k, side in enumerate(paths):
                    if k in (i, j) or not shapes[k].intersects(shapes[i]):
                        continue
                    for left_side, w, s, t in gap_ranges(segments(side), nodes):
                        if w != b or (left_side, c) not in arcs["lines"] or left_side[0] >= b[0]:
                            continue
                        stop = from_edges([line_to(e), *r[m + 3 : -n - 1]])
                        rail = from_edges([line_to(d), line_to(e), *h[z:]])
                        upper = from_edges([line_to(c), r[m + 1], *s[t:]])
                        x, y, g = poly(stop), poly(rail), poly(upper)
                        delta = (x | y | g) ^ (shapes[i] | shapes[j] | shapes[k])
                        if delta.area > 0.08:
                            continue
                        tip = [round((a[0] + e[0]) / 2 + 2), round((a[1] + e[1]) / 2)]
                        endline = reroute(line[::-1], tip, x, 32)
                        if not endline:
                            continue
                        endline = endline[::-1]
                        head = traces[j][0][0]
                        if not d[0] < head < e[0]:
                            continue
                        start = [
                            head,
                            round(d[1] + (head - d[0]) * (e[1] - d[1]) / (e[0] - d[0]) - 2),
                        ]
                        go = reroute(traces[j], start, y, 18)
                        if not go or not within([stop, rail, upper], [endline, go, traces[k]]):
                            continue
                        return {i: (stop, endline), j: (rail, go), k: (upper, traces[k])}, dict(
                            kind="两撇之间复原竖提斜肩",
                            strokes=[i + 1, j + 1, k + 1],
                            contacts=[a, b, c, d, e],
                            exposed=[left_side, c, r[m + 1], e],
                            trace_end=[line[-2:], endline[-2:]],
                            trace_head=[traces[j][0], go[0]],
                            recovered_area=round(shapes[i].area - x.area, 4),
                            changed_footprint=round(delta.area, 6),
                        )


def truncated_arc(i, paths, traces, shapes, nodes, arcs):
    """One ink curve was partly assigned to a second stroke below it."""
    line = traces[i]
    if line[0][1] < line[-1][1] + 36 or line[0][0] < line[-1][0] + 16:
        return
    first = segments(paths[i])
    for a, b, f, n in gap_ranges(first, nodes):
        if f[0][0] != "Q" or not 12 < a[0] - b[0] < 56 or not 10 < a[1] - b[1] < 48:
            continue
        if not all(e[0] == "L" for e in f[1 : n + 1]) or dist(b, line[-1]) > 34:
            continue
        piece = next((arc for u, v, arc in arcs["curves"] if (u, v) == (a, b)), None)
        if not piece:
            continue
        k = next((t for t in range(n + 1, len(f)) if coord(end(f[t])) in nodes), None)
        if k is None:
            continue
        c = end(f[k])
        if not (15 < b[0] - c[0] < 60 and 0 < c[1] - b[1] < 14):
            continue
        for j, stem in enumerate(paths):
            if i == j or not shapes[j].intersects(shapes[i]):
                continue
            for p, q, h, z in gap_ranges(segments(stem), nodes):
                if (p, q) != (c, b) or h[z][0] != "Q":
                    continue
                if dist(end(h[z - 1]), end(f[0])) > 0.1 or dist(end(h[z - 1]), b) > 21:
                    continue
                u = from_edges([piece, line_to(c), *f[k + 1 :]])
                v = from_edges([line_to(b), *h[z + 1 :]])
                x, y = poly(u), poly(v)
                delta = (x | y) ^ (shapes[i] | shapes[j])
                if delta.area > 1 or not within([u, v], [line, traces[j]]):
                    continue
                return {i: (u, line), j: (v, traces[j])}, dict(
                    kind="撇梢复原到竖顶的原弧",
                    strokes=[i + 1, j + 1],
                    contacts=[a, b, c],
                    transfer_arc=piece,
                    recovered_area=round(shapes[j].area - y.area, 4),
                    changed_footprint=round(delta.area, 6),
                )


def serif_bridge(i, paths, traces, shapes, nodes, arcs):
    """Reunite one sloping shoulder between two independent terminal arcs.

    An outer straight line from the first terminal to the last must be
    present in the typeface. Both sides of the intervening stroke must
    expose the original arc endpoints and stay in the original joint.
    """
    trace = traces[i]
    if trace[-1][1] > trace[-2][1] - 12:
        return
    for a, b, f, n in gap_ranges(segments(paths[i]), nodes):
        if not (15 < a[0] - b[0] < 45 and 1 < b[1] - a[1] < 18 and dist(trace[-1], a) < 20):
            continue
        if f[-1][0] != "Q" or gap_min_y(f[:n]) > a[1] - 8:
            continue
        for j, side in enumerate(paths):
            if j == i or not shapes[i].intersects(shapes[j]):
                continue
            for x, c, h, m in gap_ranges(segments(side), nodes):
                if x != b or not (21 < c[0] - a[0] < 75 and 20 < a[1] - c[1] < 75):
                    continue
                if h[-1][0] != "Q" or h[m + 1][0] != "Q" or m < 3:
                    continue
                for k, cap in enumerate(paths):
                    if k in (i, j) or not shapes[j].intersects(shapes[k]):
                        continue
                    for p, d, r, z in gap_ranges(segments(cap), nodes):
                        if p != c or (a, d) not in arcs["lines"] or dist(c, d) > 12:
                            continue
                        if not (r[-1][0] == "Q" and min(dist(a, end(t)) for t in r[:z]) < 4):
                            continue
                        u = from_edges([line_to(b), *f[n + 1 :]])
                        v = from_edges([line_to(a), line_to(d), line_to(c), *h[m + 1 :]])
                        w = from_edges([line_to(d), *r[z + 1 :]])
                        left, slant, right = poly(u), poly(v), poly(w)
                        delta = (left | slant | right) ^ (shapes[i] | shapes[j] | shapes[k])
                        if delta.area > 1.5:
                            continue
                        line = terminal(trace, left, a, b)
                        if not line or not within([u, v, w], [line, traces[j], traces[k]]):
                            continue
                        return {i: (u, line), j: (v, traces[j]), k: (w, traces[k])}, dict(
                            kind="两端弧面之间的斜肩复原",
                            strokes=[i + 1, j + 1, k + 1],
                            contacts=[a, b, c, d],
                            outer_segment=[a, d],
                            recovered_area=round(shapes[i].area - left.area, 4),
                            changed_footprint=round(delta.area, 6),
                        )


def gap_min_y(edges):
    return min(end(e)[1] for e in edges)


def linked_terminals(i, paths, traces, shapes, nodes, arcs):
    """Joins of a descending foot with a neighboring bar and a slant."""
    line = traces[i]
    if line[-1][1] >= line[-2][1] - 22 or abs(line[-1][0] - line[-2][0]) > 5:
        return
    for a, b, f, n in gap_ranges(segments(paths[i]), nodes):
        if not 36 < a[0] - b[0] < 72 or not 18 < b[1] - a[1] < 55 or n > 6 or f[-1][0] != "Q":
            continue
        if min(end(t)[1] for t in f[:n]) >= a[1] or dist(line[-1], a) > 38:
            continue
        for j, side in enumerate(paths):
            if j == i or not shapes[i].intersects(shapes[j]):
                continue
            for c, d, h, m in gap_ranges(segments(side), nodes):
                if (a, d) not in arcs["lines"] or abs(c[0] - b[0]) > 4 or not a[1] < c[1] < b[1]:
                    continue
                if not (15 < d[0] - a[0] < 72 and end(h[0])[1] == c[1]):
                    continue
                for k, bar in enumerate(paths):
                    if k in (i, j) or not shapes[k].intersects(shapes[i]):
                        continue
                    for p, q, r, z in gap_ranges(segments(bar), nodes):
                        if p != b or q != c or abs(traces[k][-1][1] - traces[k][-2][1]) > 3:
                            continue
                        u = from_edges([line_to(c), *f[n:]])
                        v = from_edges([line_to(a), *h[m:]])
                        w = from_edges(r[z:])
                        x, y, g = poly(u), poly(v), poly(w)
                        delta = (x | y | g) ^ (shapes[i] | shapes[j] | shapes[k])
                        if delta.area > 0.001:
                            continue
                        ta = terminal(line, x, a, c)
                        tb = terminal(traces[k], g, b, c)
                        if not ta or not tb or not within([u, v, w], [ta, traces[j], tb]):
                            continue
                        return {i: (u, ta), j: (v, traces[j]), k: (w, tb)}, dict(
                            kind="落竖与侧横、下撇的三个端面相接",
                            strokes=[i + 1, j + 1, k + 1],
                            contacts=[a, b, c, d],
                            trace_end=[[line[-1], ta[-1]], [traces[k][-1], tb[-1]]],
                            changed_footprint=round(delta.area, 6),
                        )


def buried_corner(i, paths, traces, shapes, nodes, arcs):
    """Use the actual intersection of two surrounding sides at a short root.

    Long descending entries are outside this case. Their triangular common
    ink can be needed to maintain the breadth of both strokes.
    """
    line = traces[i]
    for a, b, f, n in gap_ranges(segments(paths[i]), nodes):
        if n != 1 or f[0][0] != "L" or f[1][0] != "L":
            continue
        tip = end(f[0])
        if not 16 < b[1] - a[1] < 48 or not 25 < b[0] - a[0] < 79:
            continue
        if abs(tip[0] - a[0]) > 12 or dist(a, tip) >= dist(b, tip) or dist(tip, line[0]) > 40:
            continue
        side = LineString([tip, b])
        for j, v in enumerate(paths):
            if j == i or not shapes[i].intersects(shapes[j]):
                continue
            if shapes[j].boundary.distance(Point(a)) > 0.001:
                continue
            p = side.intersection(shapes[j].boundary)
            if p.geom_type != "Point" or p.is_empty:
                continue
            contact = tuple(p.coords[0])
            if not 5 < dist(contact, tip) < 20 or dist(contact, b) < 17:
                continue
            seam = LineString([a, contact])
            if seam.difference(shapes[j].boundary.buffer(0.002)).length > 0.002:
                continue
            witnesses = [
                k
                for k, g in enumerate(shapes)
                if k not in (i, j) and side.difference(g.boundary.buffer(0.002)).length < 0.001
            ]
            if not witnesses:
                continue
            u = from_edges([line_to(contact), *f[1:]])
            x = poly(u)
            delta = (x ^ shapes[i]) - shapes[j]
            if delta.area > 0.001:
                continue
            adj = terminal(line, x, a, contact)
            if not adj or not within([u], [adj]):
                continue
            return {i: (u, adj)}, dict(
                kind="短端止于相邻两条直边的交点",
                strokes=[i + 1, j + 1, witnesses[0] + 1],
                contacts=[a, contact, b],
                old_corner=tip,
                trace_head=[line[0], adj[0]],
                recovered_area=round(shapes[i].area - x.area, 5),
                changed_footprint=round(delta.area, 6),
            )


def rebuild(g, raw):
    result = deepcopy(g)
    cleaned, cleanup = revise(g, raw, [])
    paths, traces = cleaned["strokes"], cleaned["medians"]
    shapes = list(map(poly, paths))
    nodes = vertices(raw)
    arcs = exposed_arcs(raw)
    changed = set()
    events = []
    for method in (
        exposed_seams,
        reunite_arc,
        ordered_shoulder,
        truncated_arc,
        serif_bridge,
        linked_terminals,
        buried_corner,
    ):
        for i, path in enumerate(paths):
            if " M " in path:
                continue
            # An upright may be the shared wall of several successive
            # horizontal strokes. Consume each supported join once.
            seen = set()
            while True:
                choice = method(i, paths, traces, shapes, nodes, arcs)
                if not choice:
                    break
                updates, info = choice
                pair = tuple(info["contacts"][:2])
                if pair in seen or any(" M " in paths[z] for z in updates):
                    break
                seen.add(pair)
                for z, (u, line) in updates.items():
                    changed.add(z)
                    paths[z], traces[z], shapes[z] = u, line, poly(u)
                events.append(info)
                if method != exposed_seams:
                    break
    for i in sorted(changed):
        result["strokes"][i] = paths[i]
        result["medians"][i] = traces[i]
        if i + 1 in cleanup:
            events.append(dict(strokes=[i + 1], kind="复原文津字形", **cleanup[i + 1]))
    return result, events
