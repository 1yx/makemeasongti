"""Intrinsic measurements of horizontal turns, hooks and vertical turns."""

import numpy as np
from shapely.geometry.polygon import orient

from songti.cut.features.pie_rules import length

PIE = {"横直撇", "横弧撇", "类似横折"}
HOOK = {"齐横直折", "齐横弧折", "倾横折"}
VERT = {"垂竖折", "倾竖折", "类似竖提"}
FORMS = PIE | HOOK | VERT


def scan(p, levels):
    # Cross sections of the real outline, preserving concavities.
    a = p[:, 1, None]
    b = np.roll(a, -1, axis=0)
    i, j = np.where((a <= levels) != (b <= levels))
    f = (levels[j] - a[i, 0]) / (b[i, 0] - a[i, 0])
    hits = p[i, 0] + f * (np.roll(p[:, 0], -1)[i] - p[i, 0])
    pairs = []
    for k in range(len(levels)):
        xs = np.sort(hits[j == k])
        if len(xs) < 2:
            raise ValueError("missing section")
        pairs.append(xs[-2:])
    return np.array(pairs)


def edge_error(p, levels, pairs):
    # Inspect vertices between stations too. A sharp notch may fall entirely
    # between two stations. Linear edges attain their worst error at a vertex.
    if levels[0] > levels[-1]:
        levels, pairs = levels[::-1], pairs[::-1]
    knots = np.unique(p[(p[:, 1] > levels[0]) & (p[:, 1] < levels[-1]), 1])
    if not len(knots):
        return 0
    expected = np.column_stack([np.interp(knots, levels, x) for x in pairs.T])
    return abs(scan(p, knots) - expected).max()


def landmarks(poly, form):
    flip = -1 if form in VERT else 1
    # Read a vertical turn backwards after a half-turn. The inner corner
    # then anchors the horizontal span for all three types.
    p = np.array(orient(poly.simplify(1.8), -1).exterior.coords)[:-1] * flip
    d = np.roll(p, -1, axis=0) - p
    dx, dy = d.T
    ok = (dx > 12) & (abs(dy) < dx * 0.65)
    if form in HOOK:
        # A short upper arm may be shorter than the return of the hook.
        # Never set the frame origin on that lower edge.
        ok &= np.maximum(p[:, 1], np.roll(p[:, 1], -1)) >= p[:, 1].max() - 0.45 * np.ptp(p[:, 1])
    if not ok.any():
        raise ValueError("no horizontal")
    top = np.argmax(np.where(ok, dx, -1))
    unit = d[top] / length(d[top])
    basis = np.array([unit, [-unit[1], unit[0]]]).T
    q = (p - p[top]) @ basis
    dx, dy = (np.roll(q, -1, axis=0) - q).T
    # Lower horizontal edge ends at the start of the stroke. Restrict
    # matching to the band directly below the upper horizontal edge.
    ok = (dx < -10) & (abs(dy) < -dx * 0.33) & (q[:, 1] < -10) & (q[:, 1] > -105)
    if not ok.any():
        raise ValueError("no inside corner")
    j = np.argmax(np.where(ok, -dx, -1))
    origin = p[j]
    q -= q[j].copy()
    arm = min(-q[top, 0], -dx[j])
    if arm < 15:
        raise ValueError("short horizontal")
    return flip, p, j, top, origin, unit, basis, arm


def measure(poly, vec):
    form = vec[0]
    flip, p, j, top, origin, unit, basis, arm = landmarks(poly, form)
    # The simplified polygon only locates landmarks. Intersect the original edges.
    q = (np.asarray(poly.exterior.coords)[:-1] * flip - origin) @ basis
    lines = []

    def draw(pairs):
        lines.extend((((pairs @ basis.T) + origin) * [flip, -flip]).round(1).tolist())

    xs = -arm * np.linspace(0.76, 0.16, 9)
    ys = scan(q[:, ::-1], xs)
    draw(np.stack([np.column_stack((xs, y)) for y in ys.T], axis=1))
    w = np.diff(ys, axis=1)[:, 0]
    # Use the actual turn, excluding the starting and terminal decorations.
    zone = q[(q[:, 0] >= -min(arm * 0.5, 95)) & (q[:, 1] > -50) & (q[:, 0] < 180)]
    top_y = float(np.median(ys[:, 1]))
    f = {
        "横身粗细": np.median(w),
        "横缘起伏": np.ptp(ys, axis=0).max(),
        "横缘突变": edge_error(q[:, ::-1], xs, ys),
        "横段倾角": np.degrees(np.arctan2(unit[1], unit[0])),
        "折峰高度": zone[:, 1].max() - top_y,
        "折肩外伸": zone[:, 0].max(),
    }
    natural_head = False
    if form not in VERT and vec[3] == "无":
        f["横头错位"] = (p[(j + 1) % len(p)] - p[top]) @ unit
        # Flat and shallow bevelled starts coexist in the same uncovered
        # class. Require a single straight face across both horizontal rails.
        if form in PIE and (j + 2) % len(p) == top:
            face = (p[(j + 1) % len(p)] - p[top]) @ basis
            thickness = -face[1]
            if (
                0.85 * f["横身粗细"] <= thickness <= 1.15 * f["横身粗细"]
                and -0.05 * thickness <= face[0] <= 0.35 * thickness
            ):
                natural_head = True
    depth = -q[:, 1].min()
    if depth < 22:
        raise ValueError("short descending arm")
    # Keep the hook, head serif and end face out of body stations.
    last = 0.64 if form in HOOK | VERT else 0.82
    if form in HOOK and vec[4] == "无":
        # Locate the hook by its leftmost return, not by the left edge
        # of a sloping shaft. Leave half a hook height for the transition.
        end = q[q[:, 1] < -depth * 0.35]
        tip = end[end[:, 0].argmin()]
        top = end[end[:, 0] <= tip[0] + 6, 1].max()
        last = min(last, max(0.38, 1 - 1.5 * (depth + top) / depth))
    if form in PIE and vec[4] == "有":
        # The oblique terminal cut may cross one edge before the other.
        # Sample only where both edges of the descending arm are visible.
        last = 0.62
        if depth < 1.55 * np.median(w):
            raise ValueError("missing visible descending arm")
    t = np.linspace(0.17, last, 13)
    y = -t * depth
    pairs = scan(q, y)
    f["折后突变"] = edge_error(q, y, pairs)
    mid = pairs.mean(1)
    slope = np.gradient(mid, y)
    widths = np.diff(pairs, axis=1)[:, 0] / np.hypot(1, slope)
    draw(np.stack([np.column_stack((x, y)) for x in pairs.T], axis=1))
    deviation = mid - np.linspace(mid[0], mid[-1], len(mid))
    f["折后弯度"] = 100 * np.max(abs(deviation)) / np.hypot(np.ptp(y), np.ptp(mid))
    if form == "齐横直折" and np.max(abs(deviation)) <= 0.01 * np.median(widths):
        # Same shaft-relative straightness resolution as stroke_dimensions.mjs.
        f["折后弯度"] = 0
    f["折后转角"] = abs(
        np.diff(np.degrees(np.arctan(np.diff(pairs, axis=0) / np.diff(y)[:, None])), axis=0)
    ).max()
    f["折后粗细"] = np.median(widths[:4])
    f["末段粗细"] = np.median(widths[-4:])
    f["折后倾角"] = np.degrees(np.arctan2(mid[0] - mid[-1], np.ptp(y)))
    if form in HOOK and vec[4] == "无":
        # Keep return length comparable across different shaft scan spans.
        level = max(-0.64 * depth, top + 2)
        anchor = scan(q, np.array([level]))[0].mean()
        f["钩部回伸"] = anchor - tip[0]
        f["钩尖高度"] = depth + top
        f["钩部展宽"] = np.ptp(q[q[:, 1] < -depth * 0.66, 0])
    if form in VERT:
        if vec[3] == "无":
            end = q[q[:, 1] < -depth * 0.72]
            f["竖头展宽"] = np.ptp(end[:, 0])
        if vec[4] == "无":
            f["横尾高度"] = abs(q[(q[:, 0] < -arm * 0.65) & (q[:, 1] > -140), 1].min())
    if form in PIE and vec[4] == "无":
        f["撇端粗细"] = np.median(widths[-2:])
    measured = result(poly, lines, origin, flip, f)
    if natural_head:
        measured["natural_head"] = True
    return measured


def result(poly, lines, origin, flip, f):
    if not np.isfinite(list(f.values())).all():
        raise ValueError("invalid measurement")
    return dict(
        kind="fold",
        path=(np.array(poly.exterior.coords) * [1, -1]).round(2).tolist(),
        lines=lines,
        corner=(origin * [flip, -flip]).round(2).tolist(),
        features={k: round(float(v), 2) for k, v in f.items()},
    )


# Minimum allowance for font-size variation, in font units, degrees or
# percent of chord length (弯度). Learn the centre and spread per exact group.
def fit(samples, form):
    pie = form in PIE
    floors = {
        "横身粗细": 6,
        "横缘突变": 5,
        "折后突变": 8 if pie else 5,
        "横缘起伏": 6,
        "横段倾角": 5,
        "折峰高度": 12,
        "折肩外伸": 24,
        "横头错位": 8,
        "折后弯度": 6 if pie else 2,
        "折后转角": 12 if pie else 7,
        "折后粗细": 17 if pie else 12,
        "末段粗细": 24 if pie else 13,
        "折后倾角": 23 if pie else 9,
        "钩部回伸": 65,
        "钩尖高度": 26,
        "钩部展宽": 65,
        "竖头展宽": 19,
        "横尾高度": 18,
        "撇端粗细": 24,
    }
    # Use the descending shaft independently of the decoration being
    # tested. Edge defects, angles and absolute shaft checks stay raw.
    scaled = []
    if form in HOOK | VERT:
        scaled = ["折峰高度", "折肩外伸"]
    if form in HOOK:
        scaled.extend(["钩部回伸", "钩尖高度", "钩部展宽"])
    scaled = [k for k in scaled if k in samples[0][1]["features"]]
    shafts = np.array([r["features"]["折后粗细"] for _, r in samples])
    shaft = float(np.median(shafts))
    if shaft <= 0:
        raise ValueError("missing descending shaft")
    features = {}
    for k in samples[0][1]["features"]:
        vals = np.array([r["features"][k] for _, r in samples])
        if k in scaled:
            vals = vals / np.clip(shafts / shaft, 0.76, 1.17)
        mid = float(np.median(vals))
        tol = max(floors[k], min(2 * floors[k], 3 * float(np.median(abs(vals - mid)))))
        if k in ("钩部回伸", "钩部展宽"):
            tol = max(tol, mid * 0.48)
        low = mid - tol
        if k in ("折后弯度", "折后转角", "横缘起伏", "横尾高度"):
            low = max(0, low)
        if k in ("横缘突变", "折后突变"):
            low = 0
        if form == "齐横直折" and k == "折后弯度":
            tol = 0.2
        if form == "齐横弧折" and k == "折后弯度":
            low = max(0.2, low)
        features[k] = [round(v, 2) for v in (mid, low, mid + tol)]
    return dict(kind="fold", features=features, vertical=form in VERT, shaft=shaft, scaled=scaled)


def score(model, record):
    r = record[1]
    scale = float(np.clip(r["features"]["折后粗细"] / model["shaft"], 0.76, 1.17))
    normalized = {k: r["features"][k] / scale for k in model["scaled"]}
    excess = {}
    for k, (mid, lo, hi) in model["features"].items():
        v = normalized.get(k, r["features"][k])
        excess[k] = max(0, (lo - v) / max(0.1, mid - lo), (v - hi) / max(0.1, hi - mid))
    diagnostic = {}
    if r.get("natural_head") and "横头错位" in excess:
        excess["横头错位"] = 0
    if "钩部回伸" in excess:
        key = "钩部回伸"
        _, low, high = model["features"][key]
        value = normalized.get(key, r["features"][key])
        diagnostic[key] = dict(
            value=round(value, 2),
            bounds=[low, high],
            direction="短" if value < low else "长" if value > high else "正常",
        )
        del excess[key]
    worst = max(excess, key=excess.get)
    reason = worst + "异常" if excess[worst] else ""
    if model["vertical"]:
        reason = reason.replace("折后", "竖段").replace("末段", "竖段上部")
    return dict(
        reason=reason,
        whole=round(sum(excess.values()) / len(excess), 4),
        local=round(excess[worst], 4),
        limits=[0, 0],
        measurement=dict(
            r,
            diagnostic=diagnostic,
            scale=round(scale, 4),
            outliers=[k for k, value in excess.items() if value > 0],
            normalized={k: round(v, 2) for k, v in normalized.items()},
        ),
    )
