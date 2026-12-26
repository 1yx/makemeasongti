"""Local junction candidates derived only from an input outline and pen paths."""

from copy import deepcopy
from math import dist

from shapely.geometry import LineString, Point

from songti.repair.boundary import stitch_frames, vertices
from songti.repair.caps import line_to, reroute, stroke_end, within
from songti.repair.contact import end, from_edges, segments
from songti.repair.curves import revise
from songti.repair.landing import exposed_arcs, exposed_seams, reunite_arc, terminal
from songti.repair.necks import gap_ranges
from songti.repair.shapes import poly


def buried_tip(i, paths, traces, shapes, nodes, arcs):
    """Narrow triangular tip entirely contained in the end of another stroke.

    Demand a reversed chord already present on the adjoining stroke's side.
    Both ends of that side must be original drawing points. The continuation
    is either a pair of quadratic flanks or the underside of a flat entrance.
    """
    line = traces[i]
    for a, b, f, n in gap_ranges(segments(paths[i]), nodes):
        if n > 2 or not 6 < dist(a, b) < 32 or any(e[0] != "L" for e in f[: n + 1]):
            continue
        run = list(map(end, f[:n]))
        seam = LineString([a, b])
        depth = max(seam.distance(Point(p)) for p in run)
        if not dist(a, b) * 0.9 < depth < min(58, 3 * dist(a, b)):
            continue
        hook = f[-1][0] == f[n + 1][0] == "Q" and seam.distance(Point(line[-1])) < depth + 2
        flat = (
            n == 1
            and f[-1][0] == f[n + 1][0] == "L"
            and end(f[n + 1])[1] == b[1]
            and end(f[n + 1])[0] > b[0] + 38
            and a[0] > run[0][0]
            and end(f[-2])[1] < a[1]
            and seam.distance(Point(line[0])) < 18
            and abs(line[1][1] - line[0][1]) < 1
        )
        if not (hook or flat):
            continue
        for j, v in enumerate(paths):
            if j == i or " M " in v or not shapes[i].intersects(shapes[j]):
                continue
            edges = segments(v)
            if not any(
                t[0] == "L" and (end(edges[z - 1]), end(t)) == (b, a) for z, t in enumerate(edges)
            ):
                continue
            u = from_edges(f[n:])
            x = poly(u)
            delta = (shapes[i] ^ x) - shapes[j]
            if delta.area > 0.001 or shapes[i].area - x.area < 15:
                continue
            adjusted = terminal(line, x, a, b)
            if not adjusted and hook:
                adjusted = stroke_end(line, x, (a, b), trim=0.5)
            if not adjusted or not within([u], [adjusted]):
                continue
            return {i: (u, adjusted)}, dict(
                kind="按相邻笔原边收回深尖端",
                strokes=[i + 1, j + 1],
                contacts=[a, b],
                former_bend=round(depth, 5),
                before=run,
                recovered_area=round(shapes[i].area - x.area, 4),
                trace_ends=[[line[0], line[-1]], [adjusted[0], adjusted[-1]]],
                changed_footprint=round(delta.area, 6),
            )


def crossed_hairpin(i, paths, traces, shapes, nodes, arcs):
    """Remove the same narrow fictitious return from two overlapping strokes.

    Their hidden paths use precisely the same pair of synthetic breakpoints
    in reverse order. Require the horizontal to continue to an orthogonal
    corner and the falling stroke to reconnect to the original sloping edge.
    """
    for a, b, f, n in gap_ranges(segments(paths[i]), nodes):
        if not (2 <= n <= 6 and 30 < a[0] - b[0] < 95 and 12 < a[1] - b[1] < 50):
            continue
        if any(t[0] != "L" for t in f[: n + 2]) or (b, end(f[n + 1])) not in arcs["lines"]:
            continue
        c, d = end(f[n - 1]), end(f[n - 2])
        if min(dist(b, c), dist(d, c)) < 15 or dist(d, b) > 2 or c[0] >= b[0]:
            continue
        for j, v in enumerate(paths):
            if i == j or not shapes[i].intersects(shapes[j]):
                continue
            for p, z, h, m in gap_ranges(segments(v), nodes):
                if p != b or z != a or m < 4 or list(map(end, h[:2])) != [c, d]:
                    continue
                if any(t[0] != "L" for t in h[: m + 1]) or end(h[-2])[1] != p[1]:
                    continue
                low, high = end(h[m - 2]), end(h[m - 1])
                if low[0] != high[0] or low[1] != b[1] or high[1] != a[1] or low[0] >= b[0]:
                    continue
                left = from_edges(f[n:])
                right = from_edges(h[m - 2 :])
                x, y = poly(left), poly(right)
                delta = (x | y) ^ (shapes[i] | shapes[j])
                if delta.area > 0.001:
                    continue
                t = terminal(traces[j], y, low, high)
                if not t or not within([left, right], [traces[i], t]):
                    continue
                return {i: (left, traces[i]), j: (right, t)}, dict(
                    kind="去除交叉双边共用的折返细片",
                    strokes=[i + 1, j + 1],
                    contacts=[a, b, low, high],
                    before=[c, d],
                    backtrack=round(dist(c, b), 5),
                    trace_head=[traces[j][0], t[0]],
                    changed_footprint=round(delta.area, 6),
                )


def entry_under_crossbar(i, paths, traces, shapes, nodes, arcs):
    """A slanted entry at the intersection of a bar and its vertical."""
    trace = traces[i]
    if trace[1][1] >= trace[0][1] or trace[1][0] >= trace[0][0]:
        return
    for a, b, f, n in gap_ranges(segments(paths[i]), nodes):
        if n != 1 or (f[-1][0], f[0][0], f[1][0], f[2][0]) != ("Q", "L", "L", "Q"):
            continue
        tip = end(f[0])
        if not (8 < tip[0] - a[0] < 40 and 5 < tip[1] - a[1] < 21 and 42 < a[1] - b[1] < 164):
            continue
        if abs(tip[0] - b[0]) > 7 or dist(trace[0], a) > 32:
            continue
        side = LineString([tip, b])
        for j, bar in enumerate(shapes):
            if i == j or bar.boundary.distance(Point(a)) > 0.001:
                continue
            contact = side & bar.boundary
            if contact.is_empty or contact.geom_type != "Point" or abs(contact.y - a[1]) > 0.001:
                continue
            wall = tuple(contact.coords[0])
            if (LineString([a, wall]) - bar.boundary.buffer(0.001)).length > 0.001:
                continue
            adjacent = [
                k
                for k, s in enumerate(shapes)
                if k not in (i, j) and (side - s.boundary.buffer(0.001)).length < 0.001
            ]
            if not adjacent:
                continue
            u = from_edges([line_to(wall), *f[1:]])
            delta = (poly(u) ^ shapes[i]) - bar
            if delta.area > 0.001 or not within([u], [trace]):
                continue
            return {i: (u, trace)}, dict(
                kind="撇头止在横下缘和竖侧交点",
                strokes=[i + 1, j + 1, adjacent[0] + 1],
                contacts=[a, wall, b],
                before=[tip],
                recovered_area=round(shapes[i].area - poly(u).area, 5),
                changed_footprint=round(delta.area, 6),
            )


def fork_with_exposed_spine(i, paths, traces, shapes, nodes, arcs):
    """Restore a short exposed side of a stem between two oblique branches.

    The upper branch ends above the exposed side, and the lower one starts
    below it.  Their outline pieces currently share a reversed synthetic
    spur at the side. Reconnect both directly to the original endpoints.
    """
    line = traces[i]
    if line[-2][0] <= line[-1][0] or line[-2][1] <= line[-1][1]:
        return
    for a, b, f, n in gap_ranges(segments(paths[i]), nodes):
        if n < 2 or not (8 < b[1] - a[1] < 50 and 1 < a[0] - b[0] < 25 and dist(line[-1], a) < 21):
            continue
        if f[-1][0] != "Q" or f[n + 1][0] != "Q" or any(t[0] != "L" for t in f[: n + 1]):
            continue
        turn, retreat = end(f[0]), end(f[1])
        if turn[1] > a[1] - 7 or dist(turn, retreat) > 5:
            continue
        for j, v in enumerate(paths):
            if j == i or not shapes[i].intersects(shapes[j]):
                continue
            for c, q, g, m in gap_ranges(segments(v), nodes):
                if q != a or m < 2 or (end(g[m - 2]), end(g[m - 1])) != (retreat, turn):
                    continue
                d = end(g[m + 1])
                if (a, d) not in arcs["lines"] or dist(d, turn) > 8 or not 22 < d[1] - c[1] < 88:
                    continue
                if g[m + 2][0] != "Q" or g[-1][0] != "Q" or dist(traces[j][0], d) > 11:
                    continue
                axis = LineString([b, c])
                if max(axis.distance(Point(t)) for t in (a, d)) > 4:
                    continue
                for k, w in enumerate(paths):
                    if k in (i, j) or not shapes[k].intersects(shapes[i]):
                        continue
                    for p, z, h, left_side in gap_ranges(segments(w), nodes):
                        if p != b or z != c or retreat not in map(end, h[:left_side]):
                            continue
                        if any(t[0] != "L" for t in h[: left_side + 1]):
                            continue
                        upper = from_edges(f[n:])
                        lower = from_edges(g[m + 1 :])
                        main = from_edges([line_to(a), line_to(d), *h[left_side:]])
                        x, y, r = poly(upper), poly(lower), poly(main)
                        delta = (x | y | r) ^ (shapes[i] | shapes[j] | shapes[k])
                        if delta.area > 0.001:
                            continue
                        t = terminal(line, x, a, b)
                        head = None
                        # Start at the first section that can contain a
                        # complete sample, then resume the saved direction.
                        for dy in range(2, 13):
                            at = d[1] - dy
                            section = y & LineString([(d[0] - 20, at), (d[0] + 40, at)])
                            if section.geom_type != "LineString" or section.length < 5:
                                continue
                            head = reroute(traces[j], [round(section.centroid.x), round(at)], y, 20)
                            if head:
                                break
                        if (
                            not t
                            or not head
                            or not within([upper, lower, main], [t, head, traces[k]])
                        ):
                            continue
                        return {i: (upper, t), j: (lower, head), k: (main, traces[k])}, dict(
                            kind="两斜笔间的原字短边接回连续笔身",
                            strokes=[i + 1, j + 1, k + 1],
                            contacts=[b, a, d, c],
                            before=[turn, retreat],
                            trace_head=[traces[j][:6], head[:3]],
                            trace_end=[line[-1], t[-1]],
                            changed_footprint=round(delta.area, 6),
                        )


def align_flat_entry(original, path, proposed):
    """Inset a previously horizontal head without tilting the pen path."""
    if len(original) < 3 or original[0] == proposed[0] or len(original) != len(proposed):
        return proposed
    if not (
        original[0][1] == original[1][1] == original[2][1] and original[0][0] + 36 < original[1][0]
    ):
        return proposed
    x, y = original[0]
    shape = poly(path)
    part = shape & LineString([(x - 30, y), (original[1][0], y)])
    if part.geom_type != "LineString" or part.length < 25 or part.is_empty:
        return proposed
    near = part.bounds[0]
    if abs(near - x) > 18:
        return proposed
    head = [round(near + 3), y]
    candidate = [head, *original[1:]]
    if shape.boundary.distance(Point(head)) > 1 and shape.covers(LineString(candidate)):
        return candidate
    return proposed


def rebuild(g, raw):
    result = deepcopy(g)
    cleaned, cleanup = revise(g, raw, [])
    paths, traces = cleaned["strokes"], cleaned["medians"]
    shapes = list(map(poly, paths))
    nodes = vertices(raw)
    arcs = exposed_arcs(raw)
    changed = set()
    events = []
    prior = list(zip(paths, traces, shapes))
    stitch_frames(paths, traces, shapes, changed, events, nodes)
    # A point already collinear with an exposed frame edge needs no change.
    for z in sorted(changed):
        v, trace, old = prior[z]
        if (shapes[z] ^ old).area < 0.001 and LineString(traces[z]).equals(LineString(trace)):
            paths[z], traces[z], shapes[z] = v, trace, old
            changed.remove(z)
    events = [e for e in events if any(t - 1 in changed for t in e["strokes"])]
    for method in (
        exposed_seams,
        reunite_arc,
        buried_tip,
        crossed_hairpin,
        entry_under_crossbar,
        fork_with_exposed_spine,
    ):
        for i, path in enumerate(paths):
            if " M " in path:
                continue
            seen = set()
            while True:
                choice = method(i, paths, traces, shapes, nodes, arcs)
                if not choice:
                    break
                updates, event = choice
                pair = tuple(event["contacts"][:2])
                if pair in seen or any(" M " in paths[z] for z in updates):
                    break
                seen.add(pair)
                for z, (u, line) in updates.items():
                    if method == exposed_seams:
                        line = align_flat_entry(traces[z], u, line)
                        if z + 1 == event["strokes"][0]:
                            event["trace_ends"][1] = [line[0], line[-1]]
                    changed.add(z)
                    paths[z], traces[z], shapes[z] = u, line, poly(u)
                events.append(event)
    for z in sorted(changed):
        result["strokes"][z] = paths[z]
        result["medians"][z] = traces[z]
        if z + 1 in cleanup:
            events.append(dict(strokes=[z + 1], kind="复原文津字形", **cleanup[z + 1]))
    return result, events
