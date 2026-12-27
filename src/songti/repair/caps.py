"""Apply terminal and junction corrections to touching outlines."""

from math import dist

from shapely.geometry import LineString

from songti.repair.cap_sides import fork, lobe, wing
from songti.repair.curves import revise
from songti.repair.edges import (
    end,
    equivalent,
    from_edges,
    line_to,
    reroute,
    reversed_lines,
    segments,
    strings,
    stroke_end,
    within,
)
from songti.repair.feet import foot, foot_tip, shoulder
from songti.repair.shapes import poly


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
