"""Recover the sides of true crossings and the common seam of two terminals.

Only the input outline and the strokes of one candidate are available here.
Keep the two constructions separate. A crossing needs a complete body for
each pen. A terminal contact needs opposite sides of exactly the same cut.
"""

from copy import deepcopy
from math import dist

from shapely.geometry import LineString, Point

from songti.repair.boundary import vertices
from songti.repair.curves import revise
from songti.repair.edges import end, from_edges, segments, stroke_end, within
from songti.repair.landing import terminal
from songti.repair.necks import gap_ranges
from songti.repair.shapes import overlaps_third, poly

TOLERANCE = 0.001  # area in original font units squared


def alternatives(path, nodes):
    """A gap is bounded by two font nodes, with only new line joins inside."""
    if " M " in path:
        return
    for a, b, edges, last in gap_ranges(segments(path), nodes):
        if not 12 < dist(a, b) < 108:
            continue
        if any(command != "L" for command, _ in edges[: last + 1]):
            continue
        chord = LineString([a, b])
        # A sequence already lying on the proposed chord needs no edit.
        if all(chord.distance(Point(end(item))) < 0.1 for item in edges[:last]):
            continue
        replacement = from_edges(edges[last:])
        yield chord, replacement, poly(replacement)


def alignment(axis, line, point):
    """Unsigned cosine between a chord and the local direction of writing."""
    t = axis.project(point)
    back = axis.interpolate(max(0, t - 38))
    front = axis.interpolate(t + 38)
    (x, y), (u, v) = line.coords
    scale = back.distance(front) * line.length
    if scale < 1:
        return 0.0
    return abs((front.x - back.x) * (u - x) + (front.y - back.y) * (v - y)) / scale


def transverse(i, chord, changed, axes, parts):
    """A peer's centre should traverse the gap, well away from either end."""
    axis = axes[i]
    center = chord.centroid
    if axis.distance(chord) < 1 or alignment(axis, chord, center) < 0.70:
        return
    for j, peer in enumerate(axes):
        if j == i or not parts[j].buffer(0.005).covers(chord):
            continue
        intercept = peer.intersection(chord)
        if intercept.geom_type != "Point" or intercept.is_empty:
            continue
        if not 0.24 < chord.project(intercept, normalized=True) < 0.76:
            continue
        crossing = peer.intersection(axis)
        if crossing.geom_type != "Point" or crossing.is_empty or not changed.covers(crossing):
            continue
        if not parts[j].covers(crossing) or crossing.distance(center) > chord.length * 2:
            continue
        if any(
            min(curve.project(crossing), curve.length - curve.project(crossing)) < 34
            for curve in (axis, peer)
        ):
            continue
        if alignment(peer, chord, intercept) > 0.80:
            continue
        diff = parts[i] ^ changed
        if diff.area <= 1 or (diff - parts[j]).area >= TOLERANCE:
            continue
        # Filling raises the number of owners. Removing a redundant
        # overlap leaves the peer in place.
        if overlaps_third(parts, i, j, changed - parts[i]):
            continue
        return j


def fit_terminal(trace, shape, chord):
    if shape.covers(LineString(trace)):
        return trace
    a, b = chord.coords
    distance = [chord.distance(Point(v)) for v in (trace[0], trace[-1])]
    if min(distance) > 20:
        return
    reverse = distance[0] < distance[1]
    oriented = trace[::-1] if reverse else trace
    adjusted = terminal(oriented, shape, a, b)
    if not adjusted:
        adjusted = stroke_end(oriented, shape, (a, b), trim=0.5)
    if adjusted:
        return adjusted[::-1] if reverse else adjusted


def paired_terminal(i, chord, changed, paths, traces, axes, parts, nodes):
    """Exchange an entire shared seam only when both pens end or begin here."""

    def near_tip(curve):
        return min(chord.distance(Point(curve.coords[pos])) for pos in (0, -1)) < 44

    if not near_tip(axes[i]) or (parts[i] ^ changed).area < 1:
        return
    for j, peer in enumerate(axes):
        if j == i or not near_tip(peer) or axes[i].intersects(peer):
            continue
        if not parts[i].intersects(parts[j]):
            continue
        for bridge, other, second in alternatives(paths[j], nodes):
            if list(bridge.coords) != list(chord.coords)[::-1]:
                continue
            if (changed & second).area > TOLERANCE:
                continue
            if ((changed | second) ^ (parts[i] | parts[j])).area > TOLERANCE:
                continue
            if (parts[j] ^ second).area < 1:
                continue
            patch = (parts[i] ^ changed) | (parts[j] ^ second)
            if overlaps_third(parts, i, j, patch):
                continue
            a = fit_terminal(traces[i], changed, chord)
            b = fit_terminal(traces[j], second, chord)
            if a and b and not LineString(a).intersects(LineString(b)):
                return j, other, a, b


def rebuild(glyph, raw):
    """Run to a fixed point. Each edit removes at least one non-font vertex."""
    cleaned, notes = revise(glyph, raw, [])
    paths, traces = cleaned["strokes"], cleaned["medians"]
    parts = list(map(poly, paths))
    axes = list(map(LineString, traces))
    nodes = vertices(raw)
    result = deepcopy(glyph)
    events = []
    changed = set()
    while True:
        for i, path in enumerate(paths):
            for chord, replacement, shape in alternatives(path, nodes):
                if shape.geom_type != "Polygon" or shape.interiors:
                    continue
                match = paired_terminal(i, chord, shape, paths, traces, axes, parts, nodes)
                if match:
                    j, other, first, second = match
                    edits = {i: (replacement, first), j: (other, second)}
                    kind = "两笔按同一对原字端点分开收口"
                else:
                    j = transverse(i, chord, shape, axes, parts)
                    if j is None:
                        continue
                    edits = {i: (replacement, traces[i])}
                    kind = "在交叉笔身内接回同侧轮廓"
                if not within([p for p, _ in edits.values()], [m for _, m in edits.values()]):
                    continue
                for k, (path, trace) in edits.items():
                    paths[k], traces[k] = path, trace
                    parts[k], axes[k] = poly(path), LineString(trace)
                    changed.add(k)
                events.append(dict(kind=kind, strokes=[i + 1, j + 1]))
                break
            else:
                continue
            break
        else:
            break
    for i in sorted(changed):
        result["strokes"][i] = paths[i]
        result["medians"][i] = traces[i]
        if i + 1 in notes:
            events.append(dict(kind="重建原字轮廓", strokes=[i + 1]))
    return result, events
