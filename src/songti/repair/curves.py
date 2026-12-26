"""Generate candidates from font arcs, without referring to browser verdicts.

Discard only the small axis-aligned rectangles introduced by old raster repairs.
A run of straight edges is re-expressed as a quadratic only when every vertex
matches the original font's quadratic and sampling order, in either direction.
No new contour is fitted. An endpoint on an integer axis may be inset one unit
where the terminal point cannot absorb the uncertainty of coordinate rounding.
"""

import copy
import math
from collections import defaultdict

from shapely.geometry import LineString, Point

from songti.repair.contact import end, from_edges, segments
from songti.repair.shapes import poly


def coord(p):
    return tuple(round(float(x), 4) for x in p)


def strings(p):
    return [f"{x:.9f}".rstrip("0").rstrip(".") or "0" for x in p]


def quadratic(a, c, b, t):
    return tuple((1 - t) ** 2 * x + 2 * (1 - t) * t * y + t * t * z for x, y, z in zip(a, c, b))


def font_arcs(raw):
    index = defaultdict(list)
    for loop in raw.split("M")[1:]:
        data = segments("M" + loop.strip(" Z"))
        for i, edge in enumerate(data):
            if edge[0] != "Q":
                continue
            start = end(data[i - 1])
            ctrl = tuple(map(float, edge[1][:2]))
            stop = end(edge)
            for a, c, b in ((start, ctrl, stop), (stop, ctrl, start)):
                nodes = [quadratic(a, c, b, h / 24) for h in range(25)]
                for n in range(21):
                    index[coord(nodes[n])].append((a, c, b, n, nodes))
    return index


def recover(path, index):
    if path.count(" L ") < 16 or " M " in path:
        return path, []
    edges = segments(path)
    spans = []
    for i, edge in enumerate(edges):
        choices = index.get(coord(end(edges[i - 1])), [])
        if edge[0] != "L" or not choices:
            continue
        for a, c, b, n, nodes in choices:
            h = 0
            while h < min(24 - n, len(edges)):
                other = edges[(i + h) % len(edges)]
                if other[0] != "L" or math.dist(end(other), nodes[n + h + 1]) > 1e-5:
                    break
                h += 1
            if h < 4 or math.dist(end(edges[i - 1]), nodes[n]) > 1e-5:
                continue
            spans.append((h, i, n, nodes, a, c, b))
    if not spans:
        return path, []
    used = set()
    arcs = {}
    proofs = []
    for h, i, n, nodes, a, c, b in sorted(spans, key=lambda t: -t[0]):
        cover = {(i + j) % len(edges) for j in range(h)}
        if used & cover:
            continue
        used.update(cover)
        start, stop = n / 24, (n + h) / 24
        u, v = nodes[n], nodes[n + h]
        # The derivative at start divided by two is the displacement to the
        # restricted Bézier's middle control. This is exact de Casteljau data.
        ctl = tuple(
            x + (stop - start) * ((1 - start) * (y - z) + start * (w - y))
            for x, z, y, w in zip(u, a, c, b)
        )
        arcs[i] = ("Q", strings(ctl) + strings(v))
        proofs.append(
            dict(
                source=[a, c, b],
                steps=[n, n + h],
                vertices=h + 1,
                max_error=max(
                    round(math.dist(end(edges[(i + j) % len(edges)]), nodes[n + j + 1]), 9)
                    for j in range(h)
                ),
            )
        )
    out = [
        arcs[i] if i in arcs else edge for i, edge in enumerate(edges) if i in arcs or i not in used
    ]
    return from_edges(out), proofs


def cleanup(path):
    loops = path.split(" M ")
    if len(loops) == 1:
        return path, 0
    for piece in loops[1:]:
        data = segments("M " + piece)
        pts = [end(e) for e in data]
        axes = [set(v) for v in zip(*pts)]
        lengths = [max(s) - min(s) for s in axes]
        if (
            len(pts) != 4
            or len(set(pts)) != 4
            or any(e[0] != "L" for e in data)
            or any(len(s) != 2 for s in axes)
            or lengths[0] != lengths[1]
            or lengths[0] not in (0.25, 1)
        ):
            return path, 0
    return loops[0].rstrip(" Z") + " Z", len(loops) - 1


def terminal(path, line):
    a, b = line[-2:]
    shape = poly(path)
    length = math.dist(a, b)
    if length < 10 or (a[0] != b[0] and a[1] != b[1]) or not all(int(x) == x for x in b):
        return line, None
    clearance = shape.boundary.distance(Point(b))
    if clearance >= math.sqrt(0.5):
        return line, None
    point = [int(x + round((y - x) / length)) for x, y in zip(b, a)]
    inset = shape.boundary.distance(Point(point))
    if inset <= clearance or inset < math.sqrt(0.5) or not shape.covers(LineString([a, point])):
        return line, None
    return [*line[:-1], point], dict(
        before=b,
        after=point,
        clearance=[round(clearance, 5), round(inset, 5)],
        uncertainty=round(math.sqrt(0.5), 5),
    )


def revise(g, raw, located):
    out = copy.deepcopy(g)
    index = font_arcs(raw) if any(s.count(" L ") >= 16 for s in g["strokes"]) else {}
    notes = {}
    for i, (path, line) in enumerate(zip(g["strokes"], g["medians"], strict=True), 1):
        clean, removed = cleanup(path)
        restored, arcs = recover(clean, index)
        rebuilt = poly(restored)
        if (
            not rebuilt.covers(LineString(line))
            or rebuilt.geom_type != "Polygon"
            or rebuilt.interiors
        ):
            restored = clean
            arcs = []
        trace, shift = terminal(restored, line) if i in located else (line, None)
        if restored == path and not shift:
            continue
        out["strokes"][i - 1] = restored
        out["medians"][i - 1] = trace
        notes[i] = dict(removed_squares=removed, restored_arcs=arcs, terminal=shift)
    return out, notes
