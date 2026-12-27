"""Measure a falling stroke in its own frame. Coordinates are font units."""

import numpy as np
from shapely.geometry import Point
from shapely.geometry.polygon import orient

FORMS = {"长撇", "短撇", "左酉撇"}
STATIONS = np.linspace(0.05, 0.95, 11)


def length(v):
    return np.linalg.norm(v, axis=-1)


def arc(p):
    return np.r_[0, length(np.diff(p, axis=0)).cumsum()]


def at(p, s, t):
    return np.stack([np.interp(t, s, c) for c in p.T], axis=-1)


def shared_edge(a, b, neighbors):
    from shapely.geometry import LineString

    line = LineString([a, b])
    return any(g.boundary.buffer(0.01).covers(line) for g in neighbors if g.boundary is not None)


def edges(poly, neighbors=None):
    # Clockwise: top face, serif, right edge, end face, left edge.
    p = np.array(orient(poly.simplify(0.18), -1).exterior.coords)[:-1]
    if len(p) < 4:
        raise ValueError("no stroke body")
    h = p[:, 1].max()
    i = np.where(p[:, 1] >= h - 1)[0]
    p = np.roll(p, -i[p[i, 0].argmin()], axis=0)
    # A steep left edge can end just below the highest corner. Only
    # rotate onto a clipped top when the following edge continues right.
    if p[-1, 0] < p[0, 0] - 20 and p[-1, 1] > h - 25 and p[1, 0] <= p[0, 0]:
        p = np.roll(p, 1, axis=0)
    # A neighbouring foot can split the sloped head face into two
    # almost collinear segments. Keep the complete face out of the body.
    if neighbors and len(p) > 5:
        a, b, c = p[:3]
        u, v = b - a, c - b
        if (
            u[0] > 25
            and v[0] > 10
            and -0.8 < u[1] / u[0] < -0.15
            and abs(u[1] / u[0] - v[1] / v[0]) < 0.05
            and p[3, 0] < c[0]
            and any(g.boundary.distance(Point(b)) < 0.01 for g in neighbors)
        ):
            p = np.delete(p, 1, axis=0)
    v = np.roll(p, -1, axis=0) - p
    x, y = v.T
    near = p.sum(1) - p.sum(1).min()
    # A cut end can be vertical, diagonal or nearly horizontal.
    choices = np.where(
        (np.arange(len(p)) >= 2)
        & (np.arange(len(p)) < len(p) - 1)
        & (near < 75)
        & (y - x > 1)
        & (x < 1)
        & (length(v) > 4)
    )[0]
    if not len(choices) and neighbors:
        # A slightly inclined terminal seam must be supported along its
        # full length by another stroke, not merely end near it.
        choices = [
            j
            for j in range(2, len(p) - 1)
            if near[j] < 75
            and 16 < y[j] < 80
            and 1 <= x[j] < 0.05 * y[j]
            and shared_edge(p[j], p[j + 1], neighbors)
        ]
    if not len(choices):
        raise ValueError("missing end face")
    j = choices[np.argmax((y - x)[choices] - 1.3 * near[choices])]
    face = p[1] - p[0]
    end = j + 1
    if j > 2 and y[j - 1] > 0 and x[j - 1] <= 0 and length(v[j - 1]) < 14:
        j -= 1
    if end < len(p) - 1 and y[end] > 0 and abs(x[end]) < 2 and length(v[end]) < 18:
        end += 1
    right = p[1 : j + 1]
    left = np.vstack([p[0], p[: end - 1 : -1]])
    if min(arc(left)[-1], arc(right)[-1]) < 18:
        raise ValueError("short edge")
    return left, right, face


def roughness(p):
    # Test the original vertices too, so a very narrow notch cannot fall
    # between measuring stations. A smooth curve changes direction gradually.
    s = arc(p)
    span = min(18.0, s[-1] * 0.22)
    t = np.unique(np.r_[s, np.arange(0, s[-1], 4)])
    t = t[(t >= span * 0.45) & (t <= s[-1] - span * 0.45)]
    a, b, c = [at(p, s, t + d) for d in (-span, 0, span)]
    u = b - a
    v = c - b
    bend = np.arctan2(u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0], (u * v).sum(1))
    return np.degrees(np.abs(bend)).max()


def reverse_turn(p):
    # On a falling stroke the tangent turns clockwise. Detect a persistent
    # reversal, while allowing short straight portions and local rounding.
    s = arc(p)
    v = np.diff(at(p, s, np.linspace(0, s[-1], 10)), axis=0)
    angle = np.unwrap(np.arctan2(v[:, 1], v[:, 0]))
    return np.degrees(angle - np.minimum.accumulate(angle)).max()


def continuous_stem(head, corner, exit_point, neighbors):
    """Identify a shared rail continuing past both ends of a flat-headed 撇."""
    from shapely.geometry import LineString

    x, top = corner
    bottom = exit_point[1]
    depth = top - bottom
    cap = x - head[0]
    if not 0 < cap < depth / 4:
        return False
    rail = LineString([(x, bottom - cap), (x, top + cap)])
    return any(
        stem.boundary.buffer(0.01).covers(rail)
        and any(
            bar is not stem
            and bar.covers(LineString([head, (x + cap, top)]))
            and bar.intersection(stem).area > cap * cap
            for bar in neighbors
        )
        for stem in neighbors
    )


def double_seam(poly, a, b, c, neighbors):
    from shapely.geometry import LineString

    if not (a[0] < b[0] and b[1] > c[1] and abs(a[1] - b[1]) < 0.01 and abs(b[0] - c[0]) < 0.01):
        return False
    ab, bc = LineString([a, b]), LineString([b, c])
    # Check the unsimplified contour as well so a notch cannot disappear.
    if not poly.boundary.buffer(0.01).covers(LineString([a, b, c])):
        return False
    bars, stems = [], []
    for g in neighbors:
        if g.is_empty or g.boundary is None or g.distance(Point(b)) > 0.01:
            continue
        edge = g.boundary.buffer(0.01)
        if edge.covers(ab) and g.contains(Point((a[0] + b[0]) / 2, b[1] + 0.1)):
            bars.append(g)
        if edge.covers(bc) and g.contains(Point(b[0] + 0.1, (b[1] + c[1]) / 2)):
            stems.append(g)
    return any(bar is not stem for bar in bars for stem in stems)


def measure(poly, vec, neighbors=None, *, seat=None):
    has_serif = vec[1] in ("直", "弧", "有")  # Also support archived binary labels.
    left, right, face = edges(poly, neighbors)
    if neighbors and has_serif and vec[3] == "无":
        # A neighbouring stroke can split the top face into nearly
        # collinear segments, or bevel its upper left corner.
        from shapely.geometry import LineString

        if (
            length(face) > 55
            and length(left[1] - left[0]) < 0.1 * length(face)
            and left[1, 0] < left[0, 0]
            and shared_edge(left[0], left[1], neighbors)
        ):
            left = left[1:]
        elif (
            len(right) > 3
            and length(face) < 35
            and right[2, 0] - left[0, 0] > 60
            and shared_edge(right[0], right[1], neighbors)
        ):
            chord = LineString([left[0], right[2]])
            if chord.buffer(1.5).covers(LineString(right[:3])):
                right = right[2:]
        face = right[0] - left[0]
    s = arc(left)
    root = 0
    # A-B and B-C must each be supported by a different adjacent stroke.
    seated_head = (
        bool(neighbors)
        and vec[1] == vec[3] == "无"
        and len(right) > 2
        and double_seam(poly, left[0], right[0], right[1], neighbors)
    )
    # A horizontal cut can leave a second, sloping part of the top face.
    if abs(face[1]) < 1 and right[1, 0] - right[0, 0] > 30 and -45 < right[1, 1] - right[0, 1] < 0:
        if len(right) < 3:
            raise ValueError("short edge")
        right = right[1:]
        face = right[0] - left[0]
    # A stem can split a sloping cap into a shared and an exposed edge.
    if (
        neighbors
        and len(right) > 3
        and face[0] > 25
        and -0.5 < face[1] / face[0] < -0.1
        and right[1, 0] - right[0, 0] > 35
        and right[2, 0] < right[1, 0]
        and abs((right[1, 1] - right[0, 1]) / (right[1, 0] - right[0, 0]) - face[1] / face[0])
        < 0.08
        and shared_edge(left[0], right[0], neighbors)
    ):
        right = right[1:]
        face = right[0] - left[0]
    first = right[1] - right[0]
    if (
        len(right) >= 3
        and -17 <= first[0] <= 0
        and -40 <= first[1] <= -20
        and (abs(right[2, 0] - right[1, 0]) < 1 or vec[3] == "有")
        and (
            right[2, 1] < right[1, 1] - 12
            or (
                neighbors
                and vec[3] == "有"
                and abs(first[0]) < 0.1
                and shared_edge(right[0], right[1], neighbors)
                and right[2, 1] < right[1, 1]
                and right[-1, 1] < right[1, 1] - 12
            )
        )
    ):
        # The short return of a straight serif is not a shaft tangent.
        root = 1
    elif vec[3] == "无" and (has_serif or length(face) > 82):
        # The serif terminates at the inward turn just below the top face.
        a = arc(right)
        candidates = np.where((a >= 12) & (a <= min(75, a[-1] * 0.52)) & (a < a[-1] - 12))[0]
        if len(candidates):
            t = a[candidates]
            u = right[candidates] - at(right, a, t - 12)
            v = at(right, a, t + 12) - right[candidates]
            turn = np.arctan2(u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0], (u * v).sum(1))
            if has_serif or turn.max() > 0.28:
                root = int(candidates[turn.argmax()])
    if seated_head:
        root = 1
    elif seat is not None:
        # A verified shared rail can continue beyond the usual clipping depth.
        # Rebase width stations and tangent tests at the same exposed point.
        root = seat
    base = right[root]
    right = right[root:]
    # Locate the foot of the serif on the reference edge by projection.
    vecs = np.diff(left, axis=0)
    t = np.clip(((base - left[:-1]) * vecs).sum(1) / length(vecs) ** 2, 0, 1)
    idx = length(left[:-1] + t[:, None] * vecs - base).argmin()
    start = s[idx] + t[idx] * length(vecs[idx])
    if not seated_head:
        start = min(s[-1] * 0.48, start)
    if s[-1] - start < 1:
        raise ValueError("no exposed shaft")
    u = start + STATIONS * (s[-1] - start)
    span = min(s[-1] * 0.08, 12)
    stations = at(left, s, u)
    tangent = at(left, s, u + span) - at(left, s, u - span)
    normal = tangent[:, ::-1] * [-1, 1] / length(tangent)[:, None]
    # Intersections with the real opposite edge only. No width repair.
    rel = right[None, :, :] - stations[:, None, :]
    side = (rel * tangent[:, None, :]).sum(2)
    along = (rel * normal[:, None, :]).sum(2)
    i, j = np.where((side[:, :-1] >= 0) != (side[:, 1:] >= 0))
    f = side[i, j] / (side[i, j] - side[i, j + 1])
    w = along[i, j] + f * (along[i, j + 1] - along[i, j])
    widths = np.full(len(u), np.inf)
    np.minimum.at(widths, i[w > 0], w[w > 0])
    ok = np.isfinite(widths)
    if ok.sum() < 7 or not ok[2:-2].all():
        raise ValueError("insufficient sections")
    props = {"左缘转角": roughness(left), "右缘转角": roughness(right)}
    props["反向弯折"] = max(reverse_turn(left), reverse_turn(right))
    if vec[3] == "无":
        props["头部切面"] = (
            length(face)
            if has_serif
            else abs((face if seated_head else base - left[0]) @ normal[0])
        )
        if has_serif:
            props["衬线回收"] = length(face + left[0] - base)
    if vec[4] == "无":
        tail = right[-1] - left[-1]
        props["收笔切面"] = abs(tail @ normal[-1])
        props["收笔偏角"] = np.degrees(
            np.arccos(np.clip((tail @ normal[-1]) / length(tail), -1, 1))
        )
    return dict(
        seated_head=seated_head,
        width=[round(x, 2) if np.isfinite(x) else None for x in widths],
        features={k: round(float(v), 2) for k, v in props.items()},
        path=(np.asarray(poly.exterior.coords) * [1, -1]).round(2).tolist(),
        lines=(
            np.stack([stations[ok], stations[ok] + widths[ok, None] * normal[ok]], axis=1) * [1, -1]
        )
        .round(2)
        .tolist(),
    )


def shaft_scale(width, median):
    w = np.asarray(width[:3], float)
    ref = np.asarray(median[:3], float)
    ok = np.isfinite(w) & np.isfinite(ref) & (ref > 0)
    if not ok.any():
        return 1.0
    return float(np.clip(np.median(w[ok] / ref[ok]), 0.76, 1.17))


def fit(records):
    # Preserve absolute endpoint widths and learn how the stroke tapers
    # between them. A nearly linear taper and delayed taper are both legal.
    samples = [r for _, r in records]
    widths = np.asarray([r["width"] for r in samples], float)
    # A short stroke's final normal can miss the opposite edge in every
    # sample. Keep the station empty, including in the chart and scoring.
    observed = np.isfinite(widths).any(axis=0)
    widths = widths[:, observed]
    med = np.nanmedian(widths, axis=0)
    spread = np.nanmedian(abs(widths - med), axis=0)

    def series(values):
        result = np.full(len(observed), None, dtype=object)
        result[observed] = values.round(2)
        return result.tolist()

    padding = np.maximum(7, 3 * spread)
    low = np.minimum(med - padding, np.linspace(med[0], med[-1], len(med)) - padding)
    high = med + padding
    features = {}
    floors = {
        "反向弯折": 18,
        "头部切面": 28,
        "衬线回收": 15,
        "收笔切面": 12,
        "收笔偏角": 20,
        "左缘转角": 15,
        "右缘转角": 15,
    }
    # Only the exposed head face tracks the shaft reliably. A serif's
    # return and the terminal face vary independently of the shaft.
    scaled = ["头部切面"] if "头部切面" in samples[0]["features"] else []
    baseline = series(med)
    for key in samples[0]["features"]:
        values = np.array([r["features"][key] for r in samples])
        if key in scaled:
            values = values / [shaft_scale(r["width"], baseline) for r in samples]
        mid = np.median(values)
        tolerance = max(floors[key], 3.5 * np.median(abs(values - mid)))
        features[key] = [round(float(mid), 2), round(float(tolerance), 2)]
    return dict(
        kind="pie",
        scaled=scaled,
        stations=STATIONS.round(2).tolist(),
        median=series(med),
        low=series(low),
        high=series(high),
        features=features,
    )


def seated_tail(poly, neighbors):
    """A short taper may terminate on a flat bar before it reaches a free tip."""
    if not neighbors:
        return False
    from shapely.geometry import LineString

    left, right, _ = edges(poly)
    a, b = left[-1], right[-1]
    if abs(a[1] - b[1]) > 0.25 or not 12 < b[0] - a[0] < 55:
        return False
    seat = LineString([a, b])
    return any(
        g.bounds[1] < a[1] - 8
        and g.bounds[3] >= a[1] - 0.25
        and g.boundary.buffer(0.2).covers(seat)
        and g.intersection(poly).area < 0.1
        for g in neighbors
    )


def score(model, record, seated=False):
    _, r = record
    w = np.asarray(r["width"], float)
    valid = w[np.isfinite(w)]
    # Width of the same stroke can vary with the space available in a component.
    # Only permit a bounded common scale, never independent point correction.
    med = np.array(model["median"], float)
    common = np.isfinite(w) & np.isfinite(med)
    scale = shaft_scale(w, med)
    low = np.array(model["low"], float) * scale
    high = np.array(model["high"], float) * scale
    excess = np.maximum(0, np.maximum(w - high, low - w))
    reason = ""
    normalized = {k: r["features"][k] / scale for k in model["scaled"]}
    for k, (mid, tolerance) in model["features"].items():
        if k == "头部切面" and r.get("seated_head"):
            continue
        value = normalized.get(k, r["features"][k])
        if k.endswith("转角") or k == "反向弯折":
            if value > mid + tolerance:
                reason = k + "异常"
        elif k == "收笔偏角":
            # A join can clip a sloping end to a vertical or horizontal face.
            if value > max(65, mid + tolerance):
                reason = "收笔切面过斜"
        elif k == "收笔切面" and seated and value <= valid[-1] + 2 and valid[-1] < 0.78 * valid[0]:
            continue
        elif abs(value - mid) > tolerance:
            reason = k + "异常"
        if reason:
            break
    whole = float(np.nanmean(excess))
    local = float(np.nanmax(excess))
    if not reason:
        # Compare the thick portion independent of the onset of taper.
        # The eleven per-station residuals above are diagnostic only.
        ratio = np.median(np.sort(valid)[-3:]) / np.nanmax(med)
        if not 0.55 <= ratio <= 1.5:
            reason = "笔身宽度异常"
        elif np.any((np.diff(valid)[:-1] < -8) & (np.diff(valid)[1:] > 4)):
            reason = "笔身局部缺口"
        elif np.diff(valid).max() > 6:
            reason = "笔身局部反向增粗"
        elif (
            "收笔切面" in r["features"]
            and valid[-1] > 0.85 * valid[0]
            and med[common][-1] < med[common][0] * 0.68
        ):
            reason = "收笔未渐细"
    return dict(
        reason=reason,
        whole=round(whole / 100, 4),
        local=round(local / 100, 4),
        limits=[0.03, 0.09],
        measurement=dict(
            r,
            scale=round(float(scale), 4),
            normalized={k: round(v, 2) for k, v in normalized.items()},
        ),
    )


def crossing_repairs(poly, neighbour):
    """Propose removal of one triangular excursion fully inside a crossing."""
    from shapely.geometry import Polygon

    p = np.asarray(poly.exterior.coords)[:-1]
    a, b = np.roll(p, 1, axis=0), np.roll(p, -1, axis=0)
    u, v = p - a, b - p
    sharp = (u * v).sum(1) < -0.45 * length(u) * length(v)
    for j in np.flatnonzero(sharp & (length(u) < 45) & (length(v) < 45)):
        triangle = Polygon([a[j], p[j], b[j]])
        if not 8 < triangle.area < 540 or not neighbour.buffer(0.001).covers(triangle):
            continue
        # Both flanking edges must continue the same tangent across the gap.
        d = b[j] - a[j]
        if any(w @ d < 0.98 * length(w) * length(d) for w in (u[j - 1], v[(j + 1) % len(p)])):
            continue
        new = Polygon(np.delete(p, j, axis=0))
        if new.is_valid and abs(poly.area - new.area - triangle.area) < 0.001:
            yield new


def falling_candidates(parts, names, i):
    """Repair only duplicated ink at an actual crossing, never a white hole."""
    from shapely.geometry import Polygon

    body = parts[i]
    if body.geom_type != "Polygon" or body.is_empty or not body.is_valid:
        return
    log = []
    for ring in body.interiors:
        hole = Polygon(ring)
        if hole.area >= 20:
            return
        other = next((j for j, p in enumerate(parts) if j != i and p.covers(hole)), None)
        if other is None:
            return
        log.append(dict(kind="ownership", rule="撇缘交叉微孔", strokes=[i + 1, other + 1]))
    if log:
        body = Polygon(body.exterior)
        yield body, log
    for j, bar in enumerate(parts):
        if names[j] != "横" or not bar.intersects(body):
            continue
        for smooth in crossing_repairs(body, bar):
            yield (
                smooth,
                [*log, dict(kind="ownership", rule="撇缘交叉尖刺", strokes=[i + 1, j + 1])],
            )
