"""Vector outline registration in font units, after trimming covered ends."""

import numpy as np
from shapely.geometry import Polygon
from shapely.geometry.polygon import orient
from engine import pie_rules, fold_rules, visible_arcs

N = 384
FOLDS = {"横垂折", "垂竖折"}
STEMS = {"齐横", "垂竖", "常规竖钩", "类似竖"}


def sections(p, axis, levels):
    # Intersect both edges with parallel scan lines. Robust to redundant nodes.
    a = p[:, axis, None]
    b = np.roll(a, -1, axis=0)
    i, j = np.where((a <= levels) != (b <= levels))
    cut = (levels[j] - a[i, 0]) / (b[i, 0] - a[i, 0])
    v = p[:, 1 - axis]
    pos = v[i] + cut * (np.roll(v, -1)[i] - v[i])
    lo, hi = np.full(len(levels), np.inf), np.full(len(levels), -np.inf)
    np.minimum.at(lo, j, pos)
    np.maximum.at(hi, j, pos)
    ok = hi > lo
    if not ok.any():
        raise ValueError("missing cross section")
    return np.median([lo[ok], hi[ok]], axis=1)


def fold_anchor(p):
    x, y = p.min(0)
    X, Y = p.max(0)
    left, right = sections(
        p, 1, np.linspace(y + 0.08 * (Y - y), y + 0.31 * (Y - y), 19)
    )
    if left - x < 5:
        raise ValueError("missing arm")
    bottom, top = sections(
        p, 0, np.linspace(x + 0.18 * (left - x), x + 0.74 * (left - x), 19)
    )
    if bottom - y < 5:
        raise ValueError("missing stem")
    return np.array([left, bottom]), [top - bottom, right - left]


def clip_budget(poly, form):
    if form in fold_rules.PIE:
        # Use the descending arm, not the entire stroke, to budget the cap.
        _, _, _, _, corner, _, basis, _ = fold_rules.landmarks(poly, form)
        depth = -((np.asarray(poly.exterior.coords) - corner) @ basis)[:, 1].min()
        return None, max(1, depth * 0.12)
    if form not in FOLDS:
        return (None, None)
    p = np.asarray(poly.exterior.coords)
    if form == "垂竖折":
        p = -p
    lengths = fold_anchor(p)[0] - p.min(0)
    return 0.3 * (lengths if form == "横垂折" else lengths[::-1])


def stretch(d, length, target, start, end):
    # Only elongate the span between the two fixed-size terminal zones.
    ratio = min(1.0, length * 0.65 / max(1, start + end))
    start, end = start * ratio, end * ratio
    return d + (target - length) * np.clip((d - start) / (length - start - end), 0, 1)


def register(poly, form, features=None, name=None, cuts=None):
    record = _register(poly, form, features, name)
    # Landmark-based measurements already skip covered terminal features.
    if cuts and not isinstance(record[1], dict):
        return (*record, visible_arcs.runs(poly, cuts))
    return record


def _register(poly, form, features, name):
    # 类似竖提 is shared with 竖弯钩, whose bend has no inside corner.
    if form in fold_rules.FORMS and name in ("横撇", "横折钩", "竖折"):
        return np.asarray(poly.exterior.coords), fold_rules.measure(poly, features)
    if form in pie_rules.FORMS:
        return np.asarray(poly.exterior.coords), pie_rules.measure(poly, features)
    p = np.asarray(orient(poly, sign=1).exterior.coords)[:-1].copy()
    if form in FOLDS:
        if form == "垂竖折":
            p = -p
        origin, width = fold_anchor(p)
        p -= origin
        for i, L in enumerate((400, 500)):
            p[:, i] = -stretch(
                -p[:, i],
                -p[:, i].min(),
                L,
                24,
                145
                if form == "垂竖折" and i == 0
                else (0 if form == "横垂折" and i == 0 else 16),
            )
        if form == "垂竖折":
            p = -p
        return p, width
    if form in STEMS:
        axis = int(form != "齐横")
        u = p[:, axis]
        u -= u.min()
        L = u.max()
        a, b = sections(p, axis, np.linspace(0.35 * L, 0.62 * L, 21))
        p[:, 1 - axis] -= (a + b) / 2
        # The triangular foot of a horizontal scales with its height.
        # Pin its apex and preserve shaft thickness, limiting the deformation.
        peak = p[:, 1].argmax()
        height = p[peak, 1] - (b - a) / 2
        if not axis and u[peak] > 0.55 * L and 32 < height < 105:
            factor = np.clip(68 / height, 0.76, 1.4)
            edge = max(0, L - 2.3 * height)
            u[:] = np.interp(u, [0, edge, L], [0, 540 - (L - edge) * factor, 540])
            zone = (u >= 540 - (L - edge) * factor) & (p[:, 1] > (b - a) / 2)
            p[zone, 1] = (b - a) / 2 + (p[zone, 1] - (b - a) / 2) * factor
        else:
            u[:] = stretch(
                u, L, 540, 120 if form == "常规竖钩" else 45, 120 if not axis else 62
            )
        if form == "常规竖钩" and -p[:, 0].min() > 75:
            p[:, 0] = -stretch(-p[:, 0], -p[:, 0].min(), 190, 55, 15)
        return p, [b - a]
    # Single curves are registered in their own longitudinal frame.
    if form in {
        "类似撇",
        "常规平撇",
        "常规提",
        "倾竖",
        "倾横",
        "类似提",
        "常规捺",
        "类似捺",
        "左点",
        "常规点",
        "类似点",
        "常规斜钩",
    }:
        _, axes = np.linalg.eigh(np.cov(resample(p).T))
        direction = axes[:, 1]
        expected = {
            "倾竖": (0, 1),
            "倾横": (1, 0),
            "常规捺": (1, -1),
            "类似捺": (1, -1),
            "左点": (-1, -1),
            "常规点": (1, -1),
            "类似点": (1, -1),
            "常规斜钩": (1, -1),
        }.get(form, (1, 1))
        if direction @ expected < 0:
            direction = -direction
        angle = np.arctan2(expected[1], expected[0]) - np.arctan2(
            direction[1], direction[0]
        )
        angle = np.clip(np.arctan2(np.sin(angle), np.cos(angle)), -0.65, 0.65)
        c, s = np.cos(angle), np.sin(angle)
        p = p @ np.array([[c, s], [-s, c]])
        p -= (p.min(0) + p.max(0)) / 2
        if form in {"常规捺", "类似撇", "倾竖", "倾横", "常规提"}:
            axis = np.array(expected, dtype=float)
            axis /= np.linalg.norm(axis)
            # Stretch along the chord, leaving transverse dimensions in font units.
            u = p @ axis
            L = np.ptp(u)
            u = u - u.min()
            v = stretch(u, L, 480, 45, 60)
            p += (v - u)[:, None] * axis
            p -= (p.min(0) + p.max(0)) / 2
            return p, []
        if form in ("常规点", "左点") and features and list(features[3:]) == ["无", "无"]:
            # The production ratios form a continuum. Match broad and
            # slender dots in the same frame, retaining all local defects.
            # Outside the observed range, keep the excess deformation.
            axis = np.asarray(expected, float) / np.sqrt(2)
            normal = axis[::-1] * [-1, 1]
            length = np.ptp(p @ axis)
            ratio = np.ptp(p @ normal) / length
            bounds = (.18, .60) if form == "常规点" else (.24, .49)
            factor = .38 / np.clip(ratio, *bounds)
            p += (p @ normal)[:, None] * (factor - 1) * normal
            p -= (p.min(0) + p.max(0)) / 2
            perimeter = np.linalg.norm(np.roll(p, -1, axis=0) - p, axis=1).sum()
            return p * (1000 / perimeter), []
        return p * (1000 / poly.length), []
    # Multi-turn strokes have independent overall spans on both axes.
    extent = np.ptp(p, axis=0)
    if form in {"横倾折", "常规撇折", "常规竖弯钩"}:
        # Single bend with a free span on either side. Preserve the two
        # terminal zones instead of stretching the short edge at the bend.
        p -= p.min(0)
        for i, L in enumerate(extent):
            p[:, i] = stretch(p[:, i], L, 350, 50, 50) - 175
        return p, []
    p -= (p.min(0) + p.max(0)) / 2
    return p * (350 / extent), []


def resample(p):
    closed = np.vstack([p, p[0]])
    arc = np.r_[0, np.linalg.norm(np.diff(closed, axis=0), axis=1).cumsum()]
    t = np.arange(N) * arc[-1] / N
    return np.column_stack([np.interp(t, arc, v) for v in closed.T])


def phase(a, b):
    # Least-squares cyclic alignment, independent of SVG start vertex.
    corr = np.fft.irfft(
        (np.fft.rfft(a, axis=0) * np.fft.rfft(b, axis=0).conj()).sum(1), n=N
    )
    return np.roll(b, int(corr.argmax()), axis=0)


def nearest(a, b):
    # Bounded arc-length neighbourhood avoids matching the opposite arm.
    delta = np.arange(-N // 12, N // 12 + 1)
    ids = (np.arange(N)[:, None] + delta) % N
    diff = b[ids] - a[:, None]
    d = np.einsum("ijk,ijk->ij", diff, diff)
    j = ids[np.arange(N), d.argmin(1)]
    return j, np.sqrt(d.min(1))


def fit(samples, form):
    if (
        samples
        and isinstance(samples[0][1], dict)
        and samples[0][1].get("kind") == "fold"
    ):
        return fold_rules.fit(samples, form)
    if form in pie_rules.FORMS:
        return pie_rules.fit(samples)
    if any(len(r) == 3 for r in samples):
        straight = form in FOLDS | STEMS
        center, band, arcs = visible_arcs.fit(
            samples, N, 7 if straight else 16, 2 if straight else 6)
        widths = np.asarray([r[1] for r in samples])
        w = np.median(widths, axis=0)
        return center, band, w, np.maximum(9, 4*np.median(abs(widths-w),axis=0)), arcs
    points, widths = zip(*samples)
    curves = [resample(p) for p in points]
    # Choose only the starting phase from the most central ring.
    aligned = np.array([[phase(a, b) for b in curves] for a in curves])
    costs = ((aligned - np.array(curves)[:, None]) ** 2).mean((1, 2, 3))
    aligned = aligned[costs.argmin()]
    center = np.median(aligned, axis=0)
    # Iterate correspondence along the contour without moving the corners
    # to a different arm. Reject self intersections introduced by registration.
    matches = np.array([c[nearest(center, c)[0]] for c in aligned])
    refined = np.median(matches, axis=0)
    if Polygon(refined).is_valid:
        center = refined
    if not Polygon(center).is_valid:
        # Keep narrow bends simple by shrinking only the deformation
        # relative to the central ring, retaining the group displacement.
        for alpha in (0.75, 0.5, 0.25, 0.125):
            trial = aligned[costs.argmin()] * (1 - alpha) + center * alpha
            if Polygon(trial).is_valid:
                center = trial
                break
        else:
            raise ValueError("unstable contour")
    center = resample(center)
    distances = np.array([nearest(center, c)[1] for c in aligned])
    med = np.median(distances, axis=0)
    mad = np.median(abs(distances - med), axis=0)
    floor = 7 if form in FOLDS | STEMS else 16
    band = np.maximum(floor, med + 2.5 * 1.4826 * mad)
    # Across samples the tip may slide a few points along an otherwise
    # stable edge. Pool local spread, with a tighter window on straight stems.
    radius = 2 if form in STEMS | FOLDS else 6
    band = np.maximum.reduce([np.roll(band, i) for i in range(-radius, radius + 1)])
    widths = np.asarray(widths)
    w = np.median(widths, axis=0)
    return center, band, w, np.maximum(9, 4 * np.median(abs(widths - w), axis=0))


def score(model, record, form):
    if isinstance(model, dict) and model.get("kind") == "fold":
        return fold_rules.score(model, record)
    if form in pie_rules.FORMS:
        return pie_rules.score(model, record)
    center, band, w, margin = model[:4]
    points, width = record[:2]
    floor = 7 if form in FOLDS | STEMS else 16
    n = 5 if form in FOLDS | STEMS else 10
    if len(model) == 5:
        whole, local = visible_arcs.residual(center, band, record, model[4], floor, n)
        points = np.vstack([visible_arcs.vertices(points, run) for run in record[2]])
    else:
        if len(record) != 2:
            raise ValueError("missing visible reference arcs")
        c = phase(center, resample(points))
        j, d = nearest(c, center)
        _, back = nearest(center, c)
        scale = np.sqrt(np.maximum(1, band / floor))
        excess = np.maximum(0, np.maximum((d - band[j]) / scale[j], (back - band) / scale))
        local = float(
            np.convolve(np.r_[excess, excess[: n - 1]], np.ones(n) / n, mode="valid").max()
        )
        whole = float(excess.mean())
    # A narrow spike on a straight shaft may disappear in arc averaging.
    # Inspect unsmoothed vertices between the two terminal zones as well.
    if form in STEMS:
        axis = int(form != "齐横")
        u = points[:, axis]
        shaft = points[
            (u > (150 if form == "常规竖钩" else 60)) & (u < (340 if not axis else 452))
        ]
        if len(shaft):
            delta = shaft[:, None, :] - center
            ids = np.einsum("ijk,ijk->ij", delta, delta).argmin(1)
            peak = (np.linalg.norm(shaft - center[ids], axis=1) - band[ids]).max()
            local = max(local, float(peak) * 1.6)
    limits = (4.0, 13.0) if form in FOLDS | STEMS else (12.0, 40.0)
    reason = (
        "笔身粗细异常"
        if np.any(abs(width - w) > margin)
        else "整体差异"
        if whole > limits[0]
        else "局部差异"
        if local > limits[1]
        else ""
    )
    return dict(
        whole=round(whole / 100, 4),
        local=round(local / 100, 4),
        limits=[v / 100 for v in limits],
        reason=reason,
        widths=np.round(width, 2).tolist(),
    )


def diagram(model):
    if isinstance(model, dict):
        return model
    center, band, widths, _ = model[:4]
    p = center * [1, -1]
    lo = p.min(0) - band.max() - 8
    wh = np.ptp(p, axis=0) + 2 * band.max() + 16
    return dict(
        arcs=model[4] if len(model)==5 else 0,
        points=np.round(p, 1).tolist(),
        band=np.round(band, 1).tolist(),
        box=np.round([*lo, *wh], 1).tolist(),
        widths=np.round(widths, 1).tolist(),
    )
