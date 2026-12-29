"""Fit a directed centerline in font coordinates without modifying its source points.

Complex numbers hold (x, y) vectors. Endpoints and hard corners retain their
input coordinates. Only the new, off-curve control points are quantized.
"""

from __future__ import annotations

from itertools import pairwise
from math import isfinite, sqrt

# The stroke model treats a change of heading of 45 degrees as a corner.
_CORNER_COS = sqrt(0.5)


def _dot(a: complex, b: complex) -> float:
    return a.real * b.real + a.imag * b.imag


def _cross(a, b):
    return a.real * b.imag - a.imag * b.real


def _unit(v):
    return v / abs(v)


def _control(p):
    return complex(round(p.real, 2), round(p.imag, 2))


def _straight(points, tolerance):
    """An ordered projection bounds the entire polyline, including the gaps."""
    a, b = points[0], points[-1]
    axis = b - a
    length = abs(axis)
    if not length:
        return False
    stop = _dot(axis, axis)
    limit = length * tolerance
    previous = 0.0
    for p in points[1:-1]:
        v = p - a
        t = _dot(v, axis)
        if t < previous or t > stop or abs(_cross(v, axis)) > limit:
            return False
        previous = t
    return True


def _bounded(a, b, c, d, tolerance):
    # The endpoints are already in bounds. A single de Casteljau split
    # tightens the hull for bends whose inner controls fall outside the disk.
    if max(abs(b), abs(c)) <= tolerance:
        return True
    ab, bc, cd = (a + b) / 2, (b + c) / 2, (c + d) / 2
    return max(abs(ab), abs(cd), abs((ab + bc) / 2), abs((bc + cd) / 2)) <= tolerance


def _reverses(a, b, c, d):
    """Test the sign of one component of the quadratic derivative."""
    if a > d:
        a, b, c, d = d, c, b, a
    start, middle, end = b - a, c - b, d - c
    # start*(1-t)^2 + 2*middle*t*(1-t) + end*t^2 must stay nonnegative.
    return start < 0 or end < 0 or (middle < 0 and middle * middle > start * end)


def _within(points, times, c1, c2, tolerance):
    """Bound each cubic subarc against the corresponding source edge.

    At either endpoint, one third of the derivative times the parameter
    interval gives the offset to the nearest control of the restricted cubic.
    Project those controls onto the source edge in order. The residual is a
    Bezier curve too, so its control hull bounds the deviation between samples.
    """
    a, b = points[0], points[-1]
    # A small Euclidean error alone can still introduce a new extremum.
    if _reverses(a.real, c1.real, c2.real, b.real):
        if all(p.real <= q.real for p, q in pairwise(points)) or all(
            p.real >= q.real for p, q in pairwise(points)
        ):
            return False
    if _reverses(a.imag, c1.imag, c2.imag, b.imag):
        if all(p.imag <= q.imag for p, q in pairwise(points)) or all(
            p.imag >= q.imag for p, q in pairwise(points)
        ):
            return False
    last, handle, t0 = a, c1 - a, 0.0
    for i, t in enumerate(times[1:]):
        u = 1 - t
        left = u * u * a + 2 * u * t * c1 + t * t * c2
        right = u * u * c1 + 2 * u * t * c2 + t * t * b
        end = u * left + t * right
        start, stop = points[i], points[i + 1]
        if abs(end - stop) > tolerance:
            return False
        slope = right - left
        first = last + (t - t0) * handle
        second = end - (t - t0) * slope
        edge = stop - start
        if _dot(handle, edge) <= 0 or _dot(slope, edge) <= 0 or _dot(second - first, edge) < 0:
            return False
        size = _dot(edge, edge)
        v, w = first - start, second - start
        r1 = v - edge * min(1, max(0, _dot(v, edge) / size))
        r2 = w - edge * min(1, max(0, _dot(w, edge) / size))
        if not _bounded(last - start, r1, r2, end - stop, tolerance):
            return False
        last, handle, t0 = end, slope, t
    return True


def _intersection(a, b, incoming, outgoing):
    # A quadratic can match two endpoint tangents only at their intersection.
    d = _cross(incoming, outgoing)
    if abs(d) < 1e-9:
        return None
    s, t = _cross(b - a, outgoing) / d, _cross(incoming, b - a) / d
    if s > 0 and t > 0:
        return _control(a + incoming * s)
    return None


def _curve(points, incoming, outgoing, tolerance):
    """Least-squares fit at chord-length parameters, trying one control first."""
    a, b = points[0], points[-1]
    times = [0.0]
    for p, q in pairwise(points):
        times.append(times[-1] + abs(q - p))
    times = [s / times[-1] for s in times]

    # A free quadratic control can also be constrained to either join tangent.
    if incoming is None or outgoing is None:
        num, den = 0j, 0.0
        for p, t in zip(points[1:-1], times[1:-1], strict=True):
            u = 1 - t
            w = 2 * u * t
            num += w * (p - u * u * a - t * t * b)
            den += w * w
        c = num / den
        if incoming is not None:
            c = a + incoming * _dot(c - a, incoming)
        if outgoing is not None:
            c = b + outgoing * _dot(c - b, outgoing)
        c = _control(c)
    else:
        c = _intersection(a, b, incoming, outgoing)
    if c is not None and _within(points, times, (a + 2 * c) / 3, (b + 2 * c) / 3, tolerance):
        return "Q", c, b

    # Fixed endpoint tangents leave only two handle lengths to solve for.
    left = incoming or _unit(points[1] - a)
    right = outgoing or _unit(b - points[-2])
    aa = ab = bb = ax = bx = 0.0
    for p, t in zip(points[1:-1], times[1:-1], strict=True):
        u = 1 - t
        x = 3 * u * u * t * left
        y = -3 * t * t * u * right
        residual = p - (u * u * (1 + 2 * t) * a + t * t * (1 + 2 * u) * b)
        aa += _dot(x, x)
        ab += _dot(x, y)
        bb += _dot(y, y)
        ax += _dot(x, residual)
        bx += _dot(y, residual)
    det = aa * bb - ab * ab
    if det <= 1e-12:
        return None
    start = (ax * bb - bx * ab) / det
    end = (bx * aa - ax * ab) / det
    if min(start, end) <= 0:
        return None
    c1, c2 = _control(a + start * left), _control(b - end * right)
    if _within(points, times, c1, c2, tolerance):
        return "C", c1, c2, b
    return None


def _edge(a, b, incoming, outgoing, tolerance):
    """Join two knots without a kink, keeping both handles in the edge strip."""
    axis = _unit(b - a)

    def control(p, direction):
        sine = abs(_cross(direction, axis))
        reach = min(abs(b - a) / 3, tolerance * 1.25 / max(sine, 1e-12))
        return _control(p + direction * reach)

    if incoming is None or outgoing is None:
        c = control(a, incoming) if incoming is not None else control(b, -outgoing)
    else:
        c = _intersection(a, b, incoming, outgoing)
    if c is not None and _within((a, b), (0, 1), (a + 2 * c) / 3, (b + 2 * c) / 3, tolerance):
        return "Q", c, b
    if incoming is not None and outgoing is not None:
        c1, c2 = control(a, incoming), control(b, -outgoing)
        if _within((a, b), (0, 1), c1, c2, tolerance):
            return "C", c1, c2, b
    # A handle can vanish on the quantization grid for very short edges.
    return "L", b


def _tangent(left, right, tolerance):
    """Prefer the axis of a straight leg at the entrance to a bend."""
    a, b = left[-1] - left[-2], right[1] - right[0]
    if a.imag * b.imag <= 0:
        return complex(1 if a.real > 0 else -1, 0)
    if a.real * b.real <= 0:
        return complex(0, 1 if a.imag > 0 else -1)
    before, after = _unit(a), _unit(b)
    for leg in sorted((left, right), key=lambda s: abs(s[-1] - s[0]), reverse=True):
        if len(leg) > 2 and _straight(leg, tolerance):
            axis = _unit(leg[-1] - leg[0])
            if min(_dot(axis, before), _dot(axis, after)) > _CORNER_COS:
                return axis
    if abs(a) > 3 * abs(b):
        return before
    if abs(b) > 3 * abs(a):
        return after
    return _unit(before + after)


def _fit(points, tolerance):
    """Share a tangent at each subdivision within a smooth run."""
    stack = [(points, None, None)]
    while stack:
        run, incoming, outgoing = stack.pop()
        a, b = run[0], run[-1]
        axis = _unit(b - a) if b != a else 0j
        if (
            (incoming is None or abs(axis - incoming) < 1e-8)
            and (outgoing is None or abs(axis - outgoing) < 1e-8)
            and _straight(run, tolerance)
        ):
            yield "L", b
            continue
        if len(run) == 2:
            yield _edge(a, b, incoming, outgoing, tolerance)
            continue
        fitted = _curve(run, incoming, outgoing, tolerance)
        if fitted:
            yield fitted
            continue
        if _straight(run, tolerance * 0.5):
            # Reserve half the budget for a short transition at either end.
            yield _edge(a, b, incoming, outgoing, tolerance * 0.5)
            continue
        # Divide at the largest deviation from the chord.
        j = (
            max(range(1, len(run) - 1), key=lambda i: abs(_cross(run[i] - a, axis)))
            if axis
            else len(run) // 2
        )
        left, right = run[: j + 1], run[j:]
        tangent = _tangent(left, right, tolerance)
        stack.extend(((right, tangent, outgoing), (left, incoming, tangent)))


def _number(x):
    return str(int(x)) if x.is_integer() else str(x)


def fit_centerline(points, *, tolerance: float = 0.9) -> str:
    """Return a single open M/L/Q/C path in writing order, in font units."""
    if type(tolerance) not in (int, float) or not isfinite(tolerance) or tolerance <= 0:
        raise ValueError("Expected a finite positive tolerance")
    path = []
    for point in points:
        if (
            not isinstance(point, (list, tuple))
            or len(point) != 2
            or not all(type(x) in (float, int) and isfinite(x) for x in point)
        ):
            raise ValueError("Expected a pair of finite coordinates")
        p = complex(*point)
        if not path or p != path[-1]:
            path.append(p)
    if len(path) < 2:
        raise ValueError("Expected at least two distinct centerline points")

    tokens = ["M", _number(path[0].real), _number(path[0].imag)]
    start = 0
    for i in range(1, len(path)):
        if i < len(path) - 1:
            left, right = path[i] - path[i - 1], path[i + 1] - path[i]
            if _dot(left, right) > _CORNER_COS * abs(left) * abs(right):
                continue
        for command, *coords in _fit(path[start : i + 1], tolerance):
            tokens.append(command)
            for p in coords:
                tokens.extend((_number(p.real), _number(p.imag)))
        start = i
    return " ".join(tokens)
