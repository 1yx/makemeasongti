"""Trace original vector spans and order clockwise edges from the writing side."""

from itertools import pairwise

from bench.horizontal_ab import TURN
from bench.horizontal_ab import partition as horizontal_partition
from bench.horizontal_vectors import EPS, angle, cross, dot, main_path


def first_leg(median):
    """Ignore a short terminal deflection when locating the first body rail."""
    points = [complex(*p) for p in median]
    if len(points) < 2:
        raise ValueError("中线过短")
    a = points[0]
    reach = max(abs(p - a) for p in points)
    if reach < EPS:
        raise ValueError("中线退化")
    end = max(range(len(points)), key=lambda i: abs(points[i] - a))
    for i, p in enumerate(points[1:], 1):
        if abs(p - a) >= 0.12 * reach:
            end = i
            break
    initial = points[end] - a
    for i in range(end + 1, len(points)):
        if abs(points[i] - points[i - 1]) < EPS:
            continue
        if angle(points[i] - points[i - 1], initial) > 36:
            break
        end = i
    axis = points[end] - a
    return a + 0.38 * axis, axis / abs(axis)


def phase(edges, median):
    # Crossing the left normal on the clockwise contour gives the forward
    # side. Do not depend on the first M command, contour winding or glyph ID.
    mid, axis = first_leg(median)

    def score(edge):
        def rank(seg):
            d = seg.direction
            t = max(0, min(1, dot(mid - seg.a, d) / abs(d) ** 2))
            delta = seg.a + t * d - mid
            return (
                dot(axis, d) <= 0,
                cross(axis, delta) < -EPS,
                angle(axis, d) > 55,
                abs(delta),
                angle(axis, d),
                seg.a.real,
                seg.a.imag,
            )

        return min(map(rank, edge))

    start = min(range(len(edges)), key=lambda i: score(edges[i]))
    return edges[start:] + edges[:start]


def bridge_interiors(v):
    # Merge a connector only between two aligned original flanks. The
    # measured internal turns are retained, including any sharp seam.
    for i, left in enumerate(v):
        n = len(v)
        if left.source == "?" or v[(i + 1) % n].source != "?":
            continue
        j = i + 1
        while v[j % n].source == "?":
            j += 1
        right = v[j % n]
        chord = right.a - left.b
        if abs(chord) < EPS:
            continue
        a, b = left.tangent(True), right.tangent()
        if max(angle(a, b), angle(chord, a), angle(chord, b)) < TURN:
            yield from (k % n for k in range(i + 1, j + 1))


def decompose(name, path, median, native):
    if name == "横":
        return horizontal_partition(path, native)[0]
    v = [s for seg in main_path(path) for s in native.trace(seg)]
    cuts = {
        i for i, s in enumerate(v) if angle(v[i - 1].tangent(True), s.tangent()) >= TURN
    }
    # A round return can meet a long straight rail tangentially. Keep this
    # boundary when the adjoining curve turns significantly over its run.
    for i, s in enumerate(v):
        if s.c is not None:
            continue
        for step in (-1, 1):
            j = (i + step) % len(v)
            while v[j].c is not None:
                if angle(v[j].tangent(step > 0), s.direction) >= TURN:
                    cuts.add((i + (step > 0)) % len(v))
                    break
                j = (j + step) % len(v)
    cuts.difference_update(bridge_interiors(v))
    if len(cuts) < 2:
        raise ValueError("缺少可靠转角")
    order = sorted(cuts)
    edges = [v[i:j] if i < j else v[i:] + v[:j] for i, j in pairwise(order + order[:1])]
    return phase(edges, median)
