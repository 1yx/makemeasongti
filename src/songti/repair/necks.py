"""Restore joins where saved fragments overlap a neighboring side.

Only the original vector path and the local shapes of the relevant strokes
are used.  No character metadata or final-acceptance verdict is consulted.
"""

from copy import deepcopy
from math import dist

from shapely.geometry import LineString, Point

from songti.repair.boundary import vertices
from songti.repair.caps import line_to, reroute, within
from songti.repair.contact import end, from_edges, segments
from songti.repair.curves import coord, revise
from songti.repair.shapes import poly


def curved_entries(path, trace, vertices):
    """Yield uneven necks between the two exposed arcs of a falling stroke."""
    if trace[0][0] < trace[1][0] or trace[0][1] <= trace[1][1]:
        return
    edges = segments(path)
    for i, e in enumerate(edges):
        if e[0] != "Q" or coord(end(e)) not in vertices or dist(end(e), trace[0]) > 94:
            continue
        a = end(e)
        arc = edges[i + 1 :] + edges[: i + 1]
        for j, edge in enumerate(arc[:-1]):
            if edge[0] != "L":
                break
            b = end(edge)
            if coord(b) not in vertices:
                continue
            if (
                j < 2
                or arc[j + 1][0] != "Q"
                or not (10 < b[0] - a[0] < 74 and 36 < a[1] - b[1] < 205)
            ):
                break
            if max(end(x)[0] for x in arc[:j]) - b[0] < 7:
                break
            c = tuple(map(float, arc[j + 1][1][:2]))
            if c[0] < b[0] - 6 and c[1] < b[1] - 6:
                along = b[0] + (a[1] - b[1]) * (b[0] - c[0]) / (b[1] - c[1])
                yield arc, j, a, b, along
            break


def support_part(a, b, polygons, except_indices):
    bridge = LineString([a, b])
    for j, s in enumerate(polygons):
        if j in except_indices:
            continue
        if bridge.difference(s.boundary).length < 0.001:
            yield j


def recover_entry(i, paths, traces, shapes, original):
    """Extend the exposed tangent to the far side of a vertical.

    Original drawing nodes on the far rail and the underside of a crossbar
    must independently support the projection. Keep existing smooth joins.
    """
    trace = traces[i]
    for arc, j, a, b, along in curved_entries(paths[i], trace, original):
        tail = list(map(end, arc[:j]))
        high = max(tail, key=lambda p: p[0])
        elbow = max(Point(p).distance(LineString([a, high, b])) for p in tail)
        if elbow < max(3, dist(a, b) * 0.06):
            continue
        for point in original:
            if point[1] != a[1] or abs(point[0] - along) > 4.5 or not (36 < point[0] - b[0] < 78):
                continue
            wall = (b[0], a[1])
            for stem in support_part(b, wall, shapes, [i]):
                if shapes[stem].boundary.distance(Point(point)) > 0.001:
                    continue
                for bar in support_part(a, point, shapes, [i, stem]):
                    shape = from_edges([line_to(point), *arc[j:]])
                    polygon = poly(shape)
                    hidden = shapes[stem] | shapes[bar]
                    if ((shapes[i] ^ polygon) - hidden).area > 0.001:
                        continue
                    start = [round((a[0] + point[0]) / 2), round(a[1] - 2)]
                    updated = reroute(trace, start, polygon, min(88, dist(b, point) * 0.7))
                    if not updated or not within([shape], [updated]):
                        continue
                    if any(p[0] <= q[0] or p[1] <= q[1] for p, q in zip(updated, updated[1:])):
                        continue
                    return {i: (shape, updated)}, dict(
                        kind="按撇缘切线接到横竖原墨交点",
                        strokes=[i + 1, stem + 1, bar + 1],
                        contacts=[a, b, point],
                        projected=round(along, 5),
                        delta_from_projection=round(abs(along - point[0]), 5),
                        before=tail,
                        elbow=round(elbow, 3),
                        trace_head=[trace[:3], updated[:3]],
                        recovered_area=round(polygon.area - shapes[i].area, 4),
                    )


def gap_ranges(edges, original):
    for pos, e in enumerate(edges):
        if coord(end(e)) not in original:
            continue
        f = edges[pos + 1 :] + edges[: pos + 1]
        for i, x in enumerate(f[:-1]):
            if coord(end(x)) in original:
                if i > 0:
                    yield end(e), end(x), f, i
                break


def foot_and_turn(i, paths, traces, shapes, original):
    """A rising serif nicks a straight edge from below."""
    if abs(traces[i][0][1] - traces[i][-1][1]) > 2:
        return
    for a, b, f, z in gap_ranges(segments(paths[i]), original):
        if a[1] != b[1] or not 10 < a[0] - b[0] < 69 or z < 2:
            continue
        if not all(t[0] == "L" for t in f[: z + 2] + f[-1:]):
            continue
        left, right = end(f[z + 1]), end(f[-2])
        if left[1] != a[1] or right[1] != a[1] or left[0] > b[0] - 20 or right[0] < a[0]:
            continue
        if not 5 < a[1] - min(end(t)[1] for t in f[:z]) < 35:
            continue
        for j, v in enumerate(paths):
            if i == j or not shapes[j].intersects(shapes[i]):
                continue
            for x, y, r, n in gap_ranges(segments(v), original):
                if x != b or n > 4 or y[0] < a[0] + 13 or y[1] > a[1] - 10:
                    continue
                if abs(dist(a, y) - dist(end(r[0]), y) - dist(a, end(r[0]))) > 0.001:
                    continue
                if all(t[0] == "L" for t in r[: n + 1]):
                    u = from_edges(f[z:])
                    vnew = from_edges([line_to(a), *r[n:]])
                    if not within([u, vnew], [traces[i], traces[j]]):
                        continue
                    if ((poly(u) | poly(vnew)) ^ (shapes[i] | shapes[j])).area > 0.001:
                        continue
                    return {i: (u, traces[i]), j: (vnew, traces[j])}, dict(
                        kind="下缘平直横与下方折肩分界",
                        contacts=[a, b],
                        strokes=[i + 1, j + 1],
                        points_removed=z,
                        recovered_area=round(shapes[i].area - poly(u).area, 4),
                    )


def sloping_crossing(i, paths, traces, shapes, original):
    """Exposed sloping rails continue on either side of a straight stem."""
    line = traces[i]
    if line[0][1] >= line[-1][1] or line[-1][0] - line[0][0] < 100:
        return
    first = segments(paths[i])
    for a, b, f, n in gap_ranges(first, original):
        if not 34 < b[0] - a[0] < 90 or not 3 < b[1] - a[1] < 34:
            continue
        if not all(t[0] == "L" for t in f[: n + 2] + f[-1:]):
            continue
        if min(a[0] - end(f[-2])[0], end(f[n + 1])[0] - b[0]) < 18:
            continue
        for c, d, h, m in gap_ranges(f, original):
            if (
                c[0] != b[0]
                or d[0] != a[0]
                or not (17 < a[1] - d[1] < 55 and 17 < b[1] - c[1] < 55)
            ):
                continue
            if not all(t[0] == "L" for t in h[: m + 1]):
                continue
            if (
                min(
                    Point(a).distance(LineString([end(f[-2]), b])),
                    Point(b).distance(LineString([a, end(f[n + 1])])),
                )
                > 2.5
            ):
                continue
            upper = [x for x in f[:n] if LineString([a, b]).distance(Point(end(x))) > 4]
            lower = [x for x in h[:m] if LineString([c, d]).distance(Point(end(x))) > 4]
            if not upper or not lower:
                continue
            for j in support_part(a, d, shapes, [i]):
                wall = LineString([b, c])
                if wall.difference(shapes[j].boundary).length > 0.001:
                    continue
                fresh = f[n:]
                u = fresh.index(h[-1])
                shape = from_edges(fresh[: u + 1] + fresh[u + 1 + m :])
                area = poly(shape)
                if ((area ^ shapes[i]) - shapes[j]).area > 0.001 or not within([shape], [line]):
                    continue
                return {i: (shape, line)}, dict(
                    kind="提边依两侧露墨贯穿直竖",
                    strokes=[i + 1, j + 1],
                    contacts=[a, b, c, d],
                    before=[list(map(end, f[:n])), list(map(end, h[:m]))],
                    recovered_area=round(area.area - shapes[i].area, 4),
                )


def paired_ends(i, paths, traces, shapes, original):
    """Two opposed horizontal ends separated by a long slant.

    Four original corners define two independently supported seams. The left
    and right horizontal contours terminate on opposite rails of the slant.
    """
    if abs(traces[i][0][1] - traces[i][-1][1]) > 3:
        return
    for a, b, f, n in gap_ranges(segments(paths[i]), original):
        if not 5 < a[1] - b[1] < 39 or abs(a[0] - b[0]) > 14 or n < 3:
            continue
        if not (f[-1][0] == f[n + 1][0] == "Q" and dist(a, traces[i][-1]) < 21):
            continue
        for j, path in enumerate(paths):
            if i == j or not shapes[j].intersects(shapes[i]):
                continue
            for p, q, h, m in gap_ranges(segments(path), original):
                if p != b or q != a or m < 3 or h[-1][0] != "Q" or h[m + 1][0] != "Q":
                    continue
                if not (end(h[m + 1])[1] > a[1] + 80 and end(h[-2])[1] < b[1] - 47):
                    continue
                for c, d, t, z in gap_ranges(h, original):
                    if not (
                        35 < c[0] - a[0] < 90 and 18 < c[1] - d[1] < 44 and 1 < c[0] - d[0] < 24
                    ):
                        continue
                    if not 29 < d[0] - b[0] < 81 or abs(c[1] - a[1]) > 24 or abs(b[1] - d[1]) > 19:
                        continue
                    if not all(e[0] == "L" for e in t[: z + 1]):
                        continue
                    if max(LineString([c, d]).distance(Point(end(e))) for e in t[:z]) > 0.001:
                        continue
                    for k, other in enumerate(paths):
                        if k in (i, j) or not shapes[k].intersects(shapes[j]):
                            continue
                        if (
                            abs(traces[k][0][1] - traces[k][-1][1]) > 3
                            or dist(traces[k][0], a) > 24
                        ):
                            continue
                        left, right = segments(other), []
                        for idx, e in enumerate(left):
                            if end(e) == c:
                                right = left[idx + 1 :] + left[: idx + 1]
                                break
                        if not right or right[0][0] != "L" or end(right[0])[1] != c[1]:
                            continue
                        stops = [r for r, e in enumerate(right) if end(e) == d]
                        if len(stops) != 1 or end(right[stops[0] - 1])[1] != d[1]:
                            continue
                        rest = right[stops[0] + 1 :]
                        if a not in list(map(end, rest)) or b not in list(map(end, rest)):
                            continue
                        bar = from_edges([line_to(b), *f[n + 1 :]])
                        leg = from_edges(h[m:])
                        cap = from_edges([line_to(c), *right[: stops[0] + 1]])
                        y = traces[i][-1][1]
                        x = b[0] + (a[0] - b[0]) * (y - b[1]) / (a[1] - b[1])
                        e1 = traces[i][:-1] + [[round(x - 2), y]]
                        v = traces[k][0][1]
                        u = d[0] + (c[0] - d[0]) * (v - d[1]) / (c[1] - d[1])
                        e3 = reroute(traces[k], [round(u + 2), v], poly(cap), 12)
                        if not e3 or not within([bar, leg, cap], [e1, traces[j], e3]):
                            continue
                        delta = (poly(bar) | poly(leg) | poly(cap)) ^ (
                            shapes[i] | shapes[j] | shapes[k]
                        )
                        if delta.area > 0.08:
                            continue
                        return {i: (bar, e1), j: (leg, traces[j]), k: (cap, e3)}, dict(
                            kind="左右横端分别接斜撇两侧露墨",
                            strokes=[i + 1, j + 1, k + 1],
                            contacts=[a, b, c, d],
                            trace_end=[traces[i][-1], e1[-1]],
                            trace_head=[traces[k][0], e3[0]],
                            changed_footprint=round(delta.area, 5),
                        )


def sweep_tail(trace, shape, center, edge):
    """Center a right-descending trace on its exposed rounded terminal."""
    if shape.bounds[2] - trace[-1][0] < 62 or trace[0][1] <= trace[-1][1]:
        return
    head = [point for point in trace if point[0] < center[0] - 6]
    if len(head) < 2 or dist(head[-1], center) > 84 or shape.bounds[2] - head[-1][0] > 220:
        return
    right = shape.bounds[2] - 4
    count = round((right - head[-1][0]) / 35)
    if count < 2:
        return
    first = head[-1][0]
    steps = [first + i * (right - first) / count for i in range(1, count + 1)]
    result = head[:]
    for x in steps:
        axis = LineString([(x, shape.bounds[1] - 1), (x, shape.bounds[3] + 1)]) & shape
        if axis.geom_type != "LineString" or axis.length < 8:
            return
        p = [round(x), round(axis.centroid.y)]
        if p[0] <= result[-1][0] or p[1] >= result[-1][1]:
            return
        result.append(p)
    return result


def recover_round(i, paths, traces, shapes, original):
    """A square corner sits inside a rounded stroke with an orphan shoulder.

    Reunite the neighboring frame and its original shoulder arc, using
    the endpoints exposed on the outline and their incoming tangents.
    """
    trace = traces[i]
    if trace[0][0] >= trace[-1][0] or trace[0][1] <= trace[-1][1]:
        return
    for y, a, f, n in gap_ranges(segments(paths[i]), original):
        if not (35 < y[0] - a[0] < 100 and 28 < a[1] - y[1] < 82):
            continue
        if f[-1][0] != "Q" or f[-2][0] != "L" or f[n + 1][0] != "Q":
            continue
        x = end(f[-2])
        tip = end(f[-3])
        if not (
            15 < x[0] - y[0] < 50
            and 0 < x[1] - y[1] < 24
            and 3 < tip[0] - x[0] < 28
            and tip[1] < x[1]
        ):
            continue
        if not all(coord(z) in original for z in (x, tip)):
            continue
        for j, path in enumerate(paths):
            if i == j or not shapes[i].intersects(shapes[j]):
                continue
            for d, e, r, m in gap_ranges(segments(path), original):
                if d != a or e != y or max(m, n) > 4 or r[m + 1][0] != "L":
                    continue
                if end(r[m + 1])[0] != y[0] or y[1] - end(r[m + 1])[1] < 86:
                    continue
                corner = end(r[m - 1])
                if dist(corner, (y[0], a[1])) > 2.5:
                    continue
                u = from_edges([line_to(a), *f[n + 1 : -1]])
                v = from_edges([line_to(x), f[-1], *r[m + 1 :]])
                source, target = poly(u), poly(v)
                proposed = sweep_tail(trace, source, a, x)
                if not proposed or not within([u, v], [proposed, traces[j]]):
                    continue
                delta = (source | target) ^ (shapes[i] | shapes[j])
                if delta.area > 0.001:
                    continue
                return {i: (u, proposed), j: (v, traces[j])}, dict(
                    kind="捺下肩弧归折笔并沿露墨补全捺尾",
                    strokes=[i + 1, j + 1],
                    contacts=[a, x, y],
                    transfer_arc=f[-1],
                    tip=tip,
                    old_corner=corner,
                    trace_tail=[trace[-3:], proposed[-5:]],
                    extension=round(proposed[-1][0] - trace[-1][0], 4),
                    changed_footprint=round(delta.area, 5),
                )


def tiny_return(i, paths, traces, shapes, original):
    """A horizontal tip has an artificial pointed detour along a vertical."""
    line = traces[i]
    if line[0][0] >= line[-1][0] or abs(line[0][1] - line[-1][1]) > 3:
        return
    for a, b, f, n in gap_ranges(segments(paths[i]), original):
        if a[0] != b[0] or not (6 < a[1] - b[1] < 21) or dist(a, line[-1]) > 15:
            continue
        if f[-1][0] != "Q" or f[n + 1][0] != "Q" or not 2 <= n < 14:
            continue
        if not all(t[0] == "L" and a[0] < end(t)[0] < a[0] + 16 for t in f[:n]):
            continue
        LineString([a, b])
        for j in support_part(a, b, shapes, [i]):
            path = from_edges(f[n:])
            area = poly(path)
            if ((area ^ shapes[i]) - shapes[j]).area > 0.001:
                continue
            endline = line[:-1] + [[round(a[0] - 2), line[-1][1]]]
            if not within([path], [endline]):
                continue
            return {i: (path, endline)}, dict(
                kind="横端两弧直接收于邻竖直边",
                strokes=[i + 1, j + 1],
                contacts=[a, b],
                before=list(map(end, f[:n])),
                trace_end=[line[-1], endline[-1]],
                recovered_area=round(shapes[i].area - area.area, 4),
            )


def exposed_arcs(raw):
    return {
        coord(end(loop[n - 1])): seg
        for part in raw.split("M")[1:]
        for loop in (segments("M " + part.strip(" Z")),)
        for n, seg in enumerate(loop)
        if seg[0] == "Q"
    }


def split_serif(i, paths, traces, shapes, original, arcs):
    """Return a split exterior arc to the adjacent horizontal shoulder."""
    line = traces[i]
    if abs(line[0][0] - line[-1][0]) > 4 or line[0][1] <= line[-1][1]:
        return
    for a, b, f, n in gap_ranges(segments(paths[i]), original):
        if not (12 < a[0] - b[0] < 39 and 1 < a[1] - b[1] < 15) or n < 6 or f[-1][0] != "Q":
            continue
        if not all(e[0] == "L" for e in f[: n + 1]):
            continue
        curve = arcs.get(coord(a))
        if not curve:
            continue
        c = end(curve)
        x = line[-1][0]
        if not (b[0] < x < a[0] and 15 < c[0] - a[0] < 52 and b[1] - c[1] > 7):
            continue
        if max(end(e)[0] for e in f[:n]) < a[0] + 4:
            continue
        for j, v in enumerate(paths):
            if i == j or not shapes[j].intersects(shapes[i]):
                continue
            for p, q, r, m in gap_ranges(segments(v), original):
                if p != b or q != c or m < 6 or not all(e[0] == "L" for e in r[: m + 1]):
                    continue
                if not ({end(e) for e in f[:n]} & {end(e) for e in r[:m]}):
                    continue
                u = from_edges(f[n:])
                amended = from_edges([line_to(a), curve, *r[m + 1 :]])
                y = b[1] + (a[1] - b[1]) * (x - b[0]) / (a[0] - b[0])
                route = line[:-1] + [[x, round(y + 2)]]
                if not within([u, amended], [route, traces[j]]):
                    continue
                delta = (poly(u) | poly(amended)) ^ (shapes[i] | shapes[j])
                if delta.area > 1 or delta.length > 140:
                    continue
                return {i: (u, route), j: (amended, traces[j])}, dict(
                    kind="相接的竖脚与横肩复原分割前的原弧",
                    strokes=[i + 1, j + 1],
                    contacts=[a, b, c],
                    trace_end=[line[-1], route[-1]],
                    transfer_arc=curve,
                    flattened_vertices=[n, m],
                    changed_footprint=round(delta.area, 6),
                )


def rebuild(g, raw):
    source = deepcopy(g)
    clean, cleanup = revise(g, raw, [])
    paths, traces = clean["strokes"], clean["medians"]
    original = vertices(raw)
    curves = exposed_arcs(raw)
    shapes = list(map(poly, paths))
    changed = set()
    events = []
    for method in (
        recover_entry,
        foot_and_turn,
        sloping_crossing,
        paired_ends,
        recover_round,
        tiny_return,
        split_serif,
        descending_pair,
    ):
        for i, path in enumerate(paths):
            if " M " in path:
                continue
            args = (i, paths, traces, shapes, original)
            result = method(*args, curves) if method == split_serif else method(*args)
            if not result:
                continue
            parts, event = result
            if any(" M " in paths[j] for j in parts):
                continue
            for j, (new, route) in parts.items():
                paths[j], traces[j] = new, route
                shapes[j] = poly(new)
                changed.add(j)
            events.append(event)
    for i in sorted(changed):
        source["strokes"][i] = paths[i]
        source["medians"][i] = traces[i]
        if i + 1 in cleanup:
            events.append(dict(strokes=[i + 1], kind="复原文津字形", **cleanup[i + 1]))
    return source, events


def descending_pair(i, paths, traces, shapes, original):
    """Unpinch two descending starts at the underside of a horizontal.

    A real outside node separates the descending curves. Continue the
    narrower curve's left tangent up to the bar, then route both starts
    from inside the resulting independent open intervals.
    """
    trace = traces[i]
    if not (trace[0][0] > trace[-1][0] and trace[0][1] > trace[-1][1]):
        return
    for a, b, f, n in gap_ranges(segments(paths[i]), original):
        if not (50 < b[0] - a[0] < 118 and 10 < a[1] - b[1] < 37 and n > 1):
            continue
        if f[-1][0] != "Q" or f[n + 1][0] != "Q" or not all(t[0] == "L" for t in f[: n + 1]):
            continue
        cap = max(end(t)[0] for t in f[:n])
        if cap <= b[0] + 5 or trace[0][0] < cap - 9 or abs(trace[0][1] - a[1]) > 6:
            continue
        for j, path in enumerate(paths):
            if i == j or not shapes[j].intersects(shapes[i]):
                continue
            for p, c, h, m in gap_ranges(segments(path), original):
                if b != p or not 12 < c[0] - b[0] < 38 or not 0 < a[1] - c[1] < 7:
                    continue
                if (
                    h[-1][0] != "Q"
                    or h[m + 1][0] != "Q"
                    or not all(t[0] == "L" for t in h[: m + 1])
                ):
                    continue
                ctrl = tuple(map(float, h[-1][1][:2]))
                if ctrl[0] - b[0] < 18 or b[1] - ctrl[1] < 40:
                    continue
                x = b[0] - (a[1] - b[1]) * (ctrl[0] - b[0]) / (b[1] - ctrl[1])
                join = (x, a[1])
                if not (a[0] + 45 < x < b[0] - 3 and 12 < c[0] - x < 42):
                    continue
                for k, bar in enumerate(paths):
                    if k in (i, j) or not shapes[k].intersects(shapes[i]):
                        continue
                    for v, w, r, z in gap_ranges(segments(bar), original):
                        if v != c or w != a or r[-1][0] != "L":
                            continue
                        d = end(r[-2])
                        if d[1] != a[1] or not 0 < d[0] - c[0] < 8:
                            continue
                        if abs(traces[k][0][1] - traces[k][-1][1]) > 3:
                            continue
                        updated = from_edges([line_to(join), *f[n:]])
                        neighbor = from_edges([line_to(join), line_to(d), r[-1], *h[m + 1 :]])
                        straight = from_edges(r[z:-1])
                        left = poly(updated)
                        right = poly(neighbor)
                        bottom = poly(straight)
                        delta = (left | right | bottom) ^ (shapes[i] | shapes[j] | shapes[k])
                        if delta.area > 0.001:
                            continue
                        pt = [round((a[0] + x) / 2), round(a[1] - 2)]
                        start = [round((x + c[0]) / 2), round(a[1] - 2)]
                        forward = [trace[0], *(p for p in trace[1:] if p[0] < pt[0])]
                        newtrace = reroute(forward, pt, left, 18)
                        newother = reroute(traces[j], start, right, 21)
                        if (
                            not newtrace
                            or not newother
                            or any(
                                t[0] <= u[0] or t[1] <= u[1] for t, u in zip(newtrace, newtrace[1:])
                            )
                        ):
                            continue
                        if not within(
                            [updated, neighbor, straight], [newtrace, newother, traces[k]]
                        ):
                            continue
                        return {
                            i: (updated, newtrace),
                            j: (neighbor, newother),
                            k: (straight, traces[k]),
                        }, dict(
                            kind="撇捺起笔沿捺边切线分开并接回横底",
                            strokes=[i + 1, j + 1, k + 1],
                            contacts=[a, b, c, d],
                            projection=join,
                            control=ctrl,
                            old_pinch=round(c[0] - cap, 4),
                            new_start_width=round(c[0] - x, 4),
                            trace_head=[[trace[:2], newtrace[:2]], [traces[j][:2], newother[:2]]],
                            changed_footprint=round(delta.area, 5),
                        )
