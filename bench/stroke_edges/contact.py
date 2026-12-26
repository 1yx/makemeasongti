"""Match shared boundaries, including partial overlaps. Crossings keep both rails."""

from itertools import pairwise

from bench.horizontal_vectors import EPS, Segment, cross, dot, paths


class Neighbors:
    def __init__(self, strokes):
        self.lines = []
        self.curves = {}
        for i, path in enumerate(strokes, 1):
            for ring in paths(path):
                if (
                    sum(
                        cross(s.a, s.b)
                        + (2 / 3 * cross(s.c - s.a, s.direction) if s.c else 0)
                        for s in ring
                    )
                    > 0
                ):
                    ring = [s.reverse() for s in reversed(ring)]
                for s in ring:
                    if s.c is None:
                        self.lines.append((i, s))
                    else:
                        self.curves.setdefault(s.reverse(), set()).add(i)

    def split(self, seg, number):
        if seg.source != "?":
            yield seg
            return
        if seg.c is not None:
            ids = self.curves.get(seg, set()) - {number}
            yield seg._replace(source=str(next(iter(ids))) if len(ids) == 1 else "?")
            return
        length = abs(seg.direction)
        d = seg.direction / length
        matches = []
        for j, s in self.lines:
            if (
                j == number
                or dot(s.direction, d) >= 0
                or abs(cross(d, s.a - seg.a)) > EPS
                or abs(cross(d, s.b - seg.a)) > EPS
            ):
                continue
            start = max(0, dot(s.b - seg.a, d))
            end = min(length, dot(s.a - seg.a, d))
            if end - start > EPS:
                matches.append((start, end, j))
        if not matches:
            yield seg
            return
        limits = [0]
        for t in sorted(t for a, b, _ in matches for t in (a, b)):
            if t - limits[-1] > EPS and length - t > EPS:
                limits.append(t)
        limits.append(length)
        for a, b in pairwise(limits):
            owners = {j for lo, hi, j in matches if lo <= (a + b) / 2 <= hi}
            yield Segment(
                seg.a + a * d,
                seg.b if b == length else seg.a + b * d,
                source=str(next(iter(owners))) if len(owners) == 1 else "?",
            )


def crossings(stroke, edges, number, polygons):
    """Keep a bridge as body if the same neighbor crosses opposite sides.

    Check actual boundary crossings on both contours, not just contact with
    the neighboring ink. Other interior spans stay unverified.
    """
    from shapely import contains_xy
    from shapely.geometry import LineString

    found = {}
    for index, edge in enumerate(edges):
        for seg in edge:
            if seg.source != "?":
                continue
            mid = (
                (seg.a + seg.b) / 2
                if seg.c is None
                else (seg.a + seg.b + 2 * seg.c) / 4
            )
            for j, (bounds, other) in enumerate(polygons, 1):
                if j == number:
                    continue
                x, y, X, Y = bounds
                if (
                    x < mid.real < X
                    and y < mid.imag < Y
                    and contains_xy(other, mid.real, mid.imag)
                ):
                    found.setdefault(j, []).append((index, seg))
    shared = {}
    for j, hits in found.items():
        other = polygons[j - 1][1]
        if len(hits) < 2 or not stroke.overlaps(other):
            continue
        for a, s in hits:
            for b, t in hits:
                if a == b or dot(s.direction, t.direction) >= 0:
                    continue
                # Demand a continuous channel through both strokes.
                p, q = (s.a + s.b) / 2, (t.a + t.b) / 2
                line = LineString([(p.real, p.imag), (q.real, q.imag)])
                if other.covers(line) and stroke.buffer(EPS).covers(line):
                    shared[s] = str(j)
                    shared[t] = str(j)
                    break
    return [
        [s._replace(source="X" + shared[s]) if s in shared else s for s in edge]
        for edge in edges
    ]
