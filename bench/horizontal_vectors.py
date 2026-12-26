"""Shared straight and quadratic vector primitives for horizontal studies."""

import math
import re
from typing import NamedTuple

EPS = 0.0001
COMMAND = re.compile(r"([MLQ])([^MLQZ]+)")


def dot(a, b):
    return (a.conjugate() * b).real


def cross(a, b):
    return (a.conjugate() * b).imag


def angle(a, b):
    return abs(math.degrees(math.atan2(cross(a, b), dot(a, b))))


def point(p):
    return [round(p.real, 4), round(p.imag, 4)]


class Segment(NamedTuple):
    a: complex
    b: complex
    c: complex | None = None
    source: str = "?"

    @property
    def direction(self):
        return self.b - self.a

    def reverse(self):
        return Segment(self.b, self.a, self.c, self.source)

    def tangent(self, end=False):
        if self.c is not None:
            t = self.b - self.c if end else self.c - self.a
            if abs(t) > EPS:
                return t
        return self.direction

    def wire(self):
        return [self.source, *point(self.b), *(() if self.c is None else point(self.c))]


def paths(path):
    if re.search("[a-zA-Z]", re.sub("[MLQZ]|[eE][-+]?\\d+", "", path)):
        raise ValueError("unsupported path")
    for text in path.split("M")[1:]:
        start = a = 0j
        segs = []
        for op, args in COMMAND.findall("M" + text):
            v = list(map(float, args.split()))
            b = complex(*v[-2:])
            if op == "M":
                start = b
            elif abs(a - b) > EPS:
                segs.append(Segment(a, b, complex(*v[:2]) if op == "Q" else None))
            a = b
        if abs(a - start) > EPS:
            segs.append(Segment(a, start))
        if segs:
            yield segs


def main_path(path):
    rings = []
    for loop in paths(path):
        area = (
            sum(
                cross(s.a, s.b)
                + (2 / 3 * cross(s.c - s.a, s.direction) if s.c is not None else 0)
                for s in loop
            )
            / 2
        )
        if abs(area) >= 2:
            rings.append(loop if area < 0 else [s.reverse() for s in loop[::-1]])
    if len(rings) != 1:
        raise ValueError("主轮廓不唯一")
    return rings[0]


def edge_segments(path, points):
    """Find the clockwise span, also across the SVG closing command."""
    loop = main_path(path)
    start, end = complex(*points[0]), complex(*points[-1])
    for i, s in enumerate(loop):
        if abs(s.a - start) <= EPS:
            chain = loop[i:] + loop[:i]
            for j, t in enumerate(chain):
                if abs(t.b - end) <= EPS:
                    span = chain[: j + 1]
                    if len(span) >= 24 and all(q.c is None for q in span):
                        return sampled_segments(
                            [points[0], *[(q.b.real, q.b.imag) for q in span]]
                        )
                    return span
    raise ValueError("下降边端点与原始路径不符")


def prefix(segments, end):
    """Clip the final segment at a contact, keeping its incoming tangent."""
    result = []
    for s in segments:
        if abs(s.b - end) <= EPS:
            return result + [s]
        if dot(end - s.a, s.direction) >= 0 and dot(end - s.b, s.direction) <= 0:
            if s.c is None:
                return result + [Segment(s.a, end)]
            # Monotone descending quadratic. Solve the chord projection
            # and subdivide by de Casteljau, never refit the exposed part.
            lo, hi = 0.0, 1.0
            for _ in range(40):
                t = (lo + hi) / 2
                a = s.a + (s.c - s.a) * t
                b = s.c + (s.b - s.c) * t
                q = a + (b - a) * t
                if dot(q - end, s.direction) < 0:
                    lo = t
                else:
                    hi = t
            return result + [Segment(s.a, q, a)]
        result.append(s)
    raise ValueError("接缝不在下降边上")


def sampled_segments(points):
    """Recover only exact 24-step quadratic runs from flattened contours.

    engine.outlines.parse samples every Q at t=i/24. The midpoint determines
    the control. Verify all samples to coordinate precision; an edited vertex
    must remain visible as a join between actual line segments.
    """
    pts = [complex(*p) for p in points]
    result = []
    i = 0
    while i < len(pts) - 1:
        a = pts[i]
        if i + 24 < len(pts):
            b = pts[i + 24]
            c = 2 * pts[i + 12] - (a + b) / 2
            if a != b and all(
                abs((1 - t) ** 2 * a + 2 * t * (1 - t) * c + t * t * b - pts[i + j])
                < 0.00002
                for j in range(1, 24)
                for t in (j / 24,)
            ):
                result.append(Segment(a, b, c))
                i += 24
                continue
        if a != pts[i + 1]:
            result.append(Segment(a, pts[i + 1]))
        i += 1
    return result
