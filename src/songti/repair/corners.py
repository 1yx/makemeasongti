"""Reconstruct corners where two saved boundaries share original ink."""

from math import dist

from shapely.geometry import LineString, Point

from songti.repair.caps import line_to, reroute, within
from songti.repair.contact import end, equivalent, from_edges, segments
from songti.repair.curves import coord
from songti.repair.shapes import poly


def shared(edges):
    return {end(x): i for i, x in enumerate(edges)}


def reconnect(path, trace, slant, other, ink, rest):
    """Restore a straight underside of a horizontal crossing a shallow curve.

    The edge of a third stroke already describes the left end. Preserve its
    direction and place the original corner on the slant. Work only when
    both restored outlines have exactly the original footprint.
    """
    if abs(trace[0][1] - trace[1][1]) > 0.01 or trace[0][0] >= trace[1][0]:
        return
    first = segments(path)
    second = segments(slant)
    for t, w in enumerate(second):
        if w[0] != "L":
            continue
        a, b = end(second[t - 1]), end(w)
        if not 60 < a[0] - b[0] < 176 or not 6 < a[1] - b[1] < 34:
            continue
        if not all(coord(p) in ink for p in (a, b)):
            continue
        for h, u in enumerate(first):
            if end(u) != a or u[0] != "L":
                continue
            f = first[h:] + first[:h]
            if [x[0] for x in f[1:4]] != ["L", "L", "L"]:
                continue
            p, c, d, e = map(end, (f[-1], f[1], f[2], f[3]))
            if p[1] != a[1] or p[0] < a[0] + 120 or not b[0] + 12 < c[0] < a[0] - 12:
                continue
            if e[1] != d[1] or e[0] < a[0] + 30 or not 24 < d[1] - a[1] < 38:
                continue
            if not b[1] < c[1] < a[1] or dist(c, trace[0]) > 32 or abs(c[0] - d[0]) > 15:
                continue
            expected = b[1] + (a[1] - b[1]) * (c[0] - b[0]) / (a[0] - b[0])
            if abs(c[1] - expected) > 2 or min(abs(p[1] - c[1]), abs(d[1] - p[1])) < 3:
                continue
            x = c[0] + (d[0] - c[0]) * (a[1] - c[1]) / (d[1] - c[1])
            new = from_edges([f[0], line_to((x, a[1])), *f[2:]])
            new_other = from_edges([*second[:t], line_to(c), *second[t:]])
            before, neighbor = poly(path), poly(slant)
            if not within([new, new_other], [trace, other]):
                continue
            updated = poly(new)
            adjacent = poly(new_other)
            delta = (updated | adjacent) ^ (before | neighbor)
            support = []
            for position, part in rest:
                if not part.intersects(delta) or part.intersection(delta).area < 0.001:
                    continue
                support.append(position)
                delta = delta - part
            if delta.area > 0.001:
                continue
            moved = (before - updated - neighbor).area
            return (
                new,
                trace,
                new_other,
                other,
                dict(
                    kind="斜撇穿横底缘",
                    contacts=[a, b, c, d],
                    projection=[x, a[1]],
                    restore_slant=round(moved, 5),
                    former_offset=round(c[1] - expected, 6),
                    recovered_area=round(before.area - updated.area, 5),
                    covered_by=support,
                    changed_footprint=round(delta.area, 6),
                ),
            )


def compact_dip(trace, left, right, shape):
    """Replace a single short excursion inside an otherwise even diagonal."""
    for h in range(1, len(trace) - 1):
        a, b, c = trace[h - 1 : h + 2]
        if not left[0] - 10 < a[0] < b[0] < c[0] < right[0] + 27 or not a[1] > b[1] > c[1]:
            continue
        if not 5 < dist(a, b) < 26 or dist(a, c) > 100 or dist(b, c) < 32:
            continue
        if abs(b[1] - a[1] - (b[0] - a[0]) * (c[1] - a[1]) / (c[0] - a[0])) < 6:
            continue
        trial = trace[:h] + trace[h + 1 :]
        if shape.covers(LineString(trial)):
            return trial
    return trace


def crossed_corner(path, trace, side, other, ink):
    """The lower edge of a right-falling curve detours into a frame's elbow."""
    donor = segments(path)
    frame = segments(side)
    idx = shared(frame)
    for m, edge in enumerate(donor):
        if donor[m - 1][0] != "Q" or edge[0] != "L":
            continue
        f = donor[m:] + donor[:m]
        a, b, c = end(f[-1]), end(f[0]), end(f[1])
        if f[1][0] != "L" or not all(p in idx and coord(p) in ink for p in (a, b, c)):
            continue
        if not 33 < a[0] - b[0] < 96 or not 19 < c[1] - b[1] < 44 or abs(b[0] - c[0]) > 13:
            continue
        if not 8 < b[1] - a[1] < 34 or not 27 < c[1] - a[1] < 72:
            continue
        r = frame[idx[b] :] + frame[: idx[b]]
        if r[1][0] != "L" or end(r[1])[1] != b[1] or end(r[1])[0] > b[0] - 108:
            continue
        if frame[idx[c]][0] != "L" or end(frame[idx[c] - 1])[1] != c[1]:
            continue
        if frame[idx[a]][0] != "L" or end(frame[(idx[a] + 1) % len(frame)])[0] != a[0]:
            continue
        new = from_edges(f[1:])
        old, carrier = poly(path), poly(side)
        if not equivalent(old, carrier, new, side):
            continue
        shape = poly(new)
        fresh = compact_dip(trace, c, a, shape)
        if not within([new, side], [fresh, other]):
            continue
        return (
            new,
            fresh,
            side,
            other,
            dict(
                kind="捺下缘接回折肩",
                contacts=[a, b, c],
                median_knots_removed=len(trace) - len(fresh),
                recovered_area=round(old.area - shape.area, 5),
                changed_footprint=round(((shape | carrier) ^ (old | carrier)).area, 6),
            ),
        )


def seam(path, trace, side, other, ink):
    """Folded-back ink along a shared boundary, including very narrow slivers."""
    donor = segments(path)
    frame = segments(side)
    idx = {coord(end(t)): i for i, t in enumerate(donor)}
    old = poly(path)
    for m, edge in enumerate(frame):
        a, b = end(frame[m - 1]), end(edge)
        if (
            edge[0] != "L"
            or coord(a) not in idx
            or coord(b) not in idx
            or coord(a) not in ink
            and coord(b) not in ink
        ):
            continue
        pos = (idx[coord(b)] + 1) % len(donor)
        f = donor[pos:] + donor[:pos]
        n = (idx[coord(a)] - pos) % len(f)
        if not 1 <= n <= 7 or n + 3 >= len(f) or any(t[0] != "L" for t in f[: n + 1]):
            continue
        w = dist(a, b)
        if w < 0.04:
            continue
        line = LineString([a, b])
        projection = max(line.distance(Point(end(t))) for t in f[:n])
        jagged = (
            n >= 3 and 18 < w < 72 and 5 < projection < 15 and line.distance(LineString(trace)) > 4
        )
        cusp = (
            n >= 2
            and 50 < w < 100
            and 8 < projection < 16
            and line.distance(LineString(trace)) > 7
            and coord(a) in ink
            and coord(b) in ink
            and min(dist(a, end(f[n - 1])), dist(b, end(f[0]))) < 1.2
        )
        filament = w < 7 and 10 * w < projection < 120
        if not (filament or jagged or cusp):
            continue
        new = from_edges([line_to(a), *f[n + 1 :]])
        carrier = poly(side)
        if not equivalent(old, carrier, new, side) or not within([new], [trace]):
            continue
        shape = poly(new)
        if (shape - old).area > 0.01 or old.area - shape.area < 3:
            continue
        return (
            new,
            trace,
            side,
            other,
            dict(
                kind="细丝回到邻笔" if filament else "内侧折返归回邻边",
                contacts=[a, b],
                former_edge=list(map(end, f[:n])),
                recovered_area=round(old.area - shape.area, 4),
                excursion=round(projection, 4),
                changed_footprint=round(((shape | carrier) ^ (old | carrier)).area, 6),
            ),
        )


def give_shoulder(path, trace, side, other, ink):
    """A curved diagonal head occurs inside a long shallow pen stroke.

    Recover only when the *other* side contains both end vertices of the
    shallow stroke's exposed side and the quadratic shoulder's far vertex.
    """
    left, right = segments(path), segments(side)
    indices = shared(right)
    for i, edge in enumerate(left):
        p = end(left[i - 1])
        if edge[0] != "L" or coord(p) not in ink or p not in indices:
            continue
        f = left[i:] + left[:i]
        r = right[indices[p] :] + right[: indices[p]]
        q = end(r[-1])
        if r[0][0] != "L" or not 32 < p[0] - q[0] < 97 or not 6 < p[1] - q[1] < 36:
            continue
        if coord(q) not in ink or dist(other[0], p) > 22 or end(edge)[0] < p[0] + 22:
            continue
        if not (f[1][0] == f[2][0] == "Q" and r[-1][0] == "Q"):
            continue
        z = end(f[2])
        if (
            coord(z) not in ink
            or z not in indices
            or not 12 < p[1] - z[1] < 49
            or abs(z[0] - p[0]) > 18
        ):
            continue
        h = next((h for h, e in enumerate(f) if end(e) == q), None)
        j = next((j for j, e in enumerate(r) if end(e) == z), None)
        if h is None or j is None or not 2 < j < 8 or not 3 < h < 11:
            continue
        if not all(t[0] == "L" for t in f[3 : h + 1] + r[1 : j + 1]):
            continue
        if set(map(end, f[3:h])) != set(map(end, r[1:j])):
            continue
        new_u = from_edges([line_to(q), *f[h + 1 :]])
        new_v = from_edges([r[0], *f[:3], *r[j + 1 :]])
        old, orig = poly(path), poly(side)
        if not equivalent(old, orig, new_u, new_v) or not within([new_u, new_v], [trace, other]):
            continue
        updated, restored = poly(new_u), poly(new_v)
        return (
            new_u,
            trace,
            new_v,
            other,
            dict(
                kind="浅斜笔下方的撇头原弧",
                contacts=[p, q, z],
                transferred=f[:3],
                recovered_area=round(old.area - updated.area, 5),
                restored_area=round(restored.area - orig.area, 5),
                changed_footprint=round(((old | orig) ^ (updated | restored)).area, 6),
            ),
        )


def rejoin_bent(path, trace, side, other, ink):
    """Eliminate a sharp upward spike at the start of an otherwise level bar."""
    if trace[1][0] < trace[0][0] + 36 or abs(trace[1][1] - trace[0][1]) > 4:
        return
    left, right = segments(path), segments(side)
    indices = shared(right)
    for i, edge in enumerate(left):
        a = end(left[i - 1])
        if a not in indices or coord(a) not in ink or edge[0] != "L" or left[i - 1][0] != "L":
            continue
        f = left[i:] + left[:i]
        if end(f[-2])[1] != a[1] or end(f[-2])[0] < a[0] + 55 or dist(trace[0], a) > 38:
            continue
        for n in range(1, min(7, len(left) - 2)):
            b = end(f[n])
            if b not in indices or coord(b) not in ink or f[n + 1][0] != "L":
                continue
            if not 19 < b[1] - a[1] < 43 or not 0 < b[0] - a[0] < 38 or end(f[n + 1])[1] != b[1]:
                continue
            if max(end(x)[1] for x in f[:n]) < b[1] + 13 or not all(
                t[0] == "L" for t in f[: n + 1]
            ):
                continue
            ridx = (indices[b] + 1) % len(right)
            steps = (indices[a] - ridx) % len(right)
            r = right[ridx:] + right[:ridx]
            if steps > 3 or any(t[0] != "L" for t in r[: steps + 1]):
                continue
            if any(LineString([a, b]).distance(Point(end(x))) > 3 for x in r[: steps + 1]):
                continue
            new_u = from_edges(
                [line_to(end(t)) for t in reversed(r[:steps])] + [line_to(b), *f[n + 1 :]]
            )
            old, orig = poly(path), poly(side)
            if not equivalent(old, orig, new_u, side):
                continue
            updated = poly(new_u)
            head = [round((a[0] + b[0]) / 2 + 3), round((a[1] + b[1]) / 2)]
            new_trace = reroute(trace, head, updated, 18)
            if not new_trace or not within([new_u], [new_trace]):
                continue
            return (
                new_u,
                new_trace,
                side,
                other,
                dict(
                    kind="横头上伸斜尖",
                    contacts=[a, b],
                    former_edge=list(map(end, f[:n])),
                    recovered_area=round(old.area - updated.area, 5),
                    trace_head=[trace[0], head],
                    changed_footprint=round(((old | orig) ^ (updated | orig)).area, 6),
                ),
            )


def downstroke_approach(path, trace):
    """Recenter a shallow zigzag at the head of a descending stem."""
    if len(trace) < 5:
        return trace
    a, b, c, d = trace[:4]
    if not (
        a[0] + 6 < b[0]
        and b[0] > c[0] + 13
        and abs(c[0] - d[0]) < 3
        and a[1] > b[1] + 13
        and b[1] > c[1] + 18
        and c[1] > d[1] + 41
    ):
        return trace
    outline = poly(path)
    spans = []
    for y in (b[1], c[1]):
        cut = outline.intersection(LineString([(b[0] - 90, y), (b[0] + 90, y)]))
        if cut.geom_type != "LineString" or not 37 < cut.length < 94:
            return trace
        spans.append(cut.centroid.x)
    if abs(spans[0] - spans[1]) > 2 or abs(c[0] - spans[1]) > 3:
        return trace
    new_mid = [round(a[0] + (c[0] - a[0]) * (a[1] - b[1]) / (a[1] - c[1])), b[1]]
    updated = [a, new_mid, *trace[2:]]
    if not outline.covers(LineString(updated)):
        return trace
    return updated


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


def rebuild_pairs(paths, traces, shapes, changed, events, ink):
    for i, trace in enumerate(traces):
        for j, other in enumerate(traces):
            if i == j or " M " in paths[i] + paths[j] or not shapes[i].intersects(shapes[j]):
                continue
            for method in (
                reconnect,
                crossed_corner,
                inside_serif,
                seam,
                give_shoulder,
                rejoin_bent,
                side_root,
                bar_foot,
                below_slant,
            ):
                if method in (reconnect, side_root):
                    others = ((z + 1, d) for z, d in enumerate(shapes) if z not in (i, j))
                    choice = method(paths[i], traces[i], paths[j], traces[j], ink, others)
                else:
                    choice = method(paths[i], traces[i], paths[j], traces[j], ink)
                if not choice:
                    continue
                new, new_trace, adjacent, new_other, info = choice
                if adjacent != paths[j] or new_other != traces[j]:
                    changed.add(j)
                changed.add(i)
                paths[i], traces[i], paths[j], traces[j] = new, new_trace, adjacent, new_other
                shapes[i], shapes[j] = poly(new), poly(adjacent)
                events.append(dict(strokes=[i + 1, j + 1], **info))
                break
    for i in sorted(changed):
        newer = downstroke_approach(paths[i], traces[i])
        if newer != traces[i]:
            events.append(
                dict(strokes=[i + 1], kind="竖头中线回正", trace_head=[traces[i][:3], newer[:3]])
            )
            traces[i] = newer
