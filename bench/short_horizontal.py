"""Offline six-edge experiment. Run from v2 with python -m bench.short_horizontal.

Use passed horizontals to estimate the bow limit, holding out the entire
review cohort. The six edges are located from the target contour alone.
"""

import itertools
import json
from pathlib import Path

import numpy as np
from shapely.geometry import Polygon
from shapely.geometry.polygon import orient

from bench.horizontal_vectors import EPS, angle, cross, edge_segments, sampled_segments
from engine.admission import digest, read
from engine.outlines import parse

PAGE = Path("build/stem10")
JOIN_TOLERANCE = 0.01  # degrees, numerical tolerance for matching tangents


def split(points):
    """Clockwise from the start of the top rail, independent of SVG phase."""
    poly = Polygon(points)
    if not poly.is_valid or poly.is_empty or poly.interiors or not poly.area:
        raise ValueError("外轮廓未形成单一有效墨区")
    poly = orient(poly, sign=-1)
    p = np.array(poly.exterior.coords[:-1])
    p = p[np.any(p != np.roll(p, 1, axis=0), axis=1)]
    d = np.roll(p, -1, axis=0) - p
    # Coalesce redundant collinear samples for rail discovery only. All
    # measurements below still use every vertex of the original contour.
    q = np.array(poly.simplify(poly.length * 1e-9).exterior.coords[:-1])
    lines = np.roll(q, -1, axis=0) - q
    anchors = []
    for direction in (1, -1):
        # Select supports by horizontal projection. Include collinear fragments
        # on both sides of a notch so that its vertices enter the test.
        dx = lines[:, 0] * direction
        dx[abs(lines[:, 1]) > 0.3 * dx] = 0
        idx = int(dx.argmax())
        if dx[idx] <= 0:
            raise ValueError("无法定位横向笔身")
        anchors.append(idx)
    top, bottom = anchors
    width = q[top, 1] - q[bottom, 1]
    if width <= 0:
        raise ValueError("上下缘次序错误")

    def ends(i):
        v = lines[i] / np.linalg.norm(lines[i])
        on = abs((p - q[i]) @ np.array([-v[1], v[0]])) <= width * 1e-5
        ok = on & np.roll(on, -1) & (d @ v > 0)
        a = np.flatnonzero(ok)
        if not len(a):
            raise ValueError("横缘端点不确定")
        return a[np.argmin(p[a] @ v)], (a[np.argmax(p[a] @ v)] + 1) % len(p)

    a, b = ends(top)
    e, f = ends(bottom)
    p = np.roll(p, -a, axis=0)
    b, e, f = [(i - a) % len(p) for i in (b, e, f)]
    if not 0 < b < e < f or e - b < 3:
        raise ValueError("横尾衬线缺失或折返")
    c = b + int(p[b : e + 1, 1].argmax())
    tip = c + int(p[c : e + 1, 0].argmax())
    if not b < c < tip < e:
        raise ValueError("峰顶或最右端无法分离")
    corners = [0, b, c, tip, e, f, len(p)]
    loop = np.vstack([p, p[0]])
    return [loop[i : j + 1] for i, j in itertools.pairwise(corners)]


def quadratic(p):
    """Fixed endpoints, least-squares control with closest-point reparameterization."""
    if len(p) < 3:
        return (p[0] + p[-1]) / 2, 0.0
    u = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    u /= u[-1]
    t = u[:, None]
    for _ in range(32):
        h = 2 * (1 - t) * t
        base = (1 - t) ** 2 * p[0] + t**2 * p[-1]
        ctrl = (h * (p - base)).sum(axis=0) / (h**2).sum()
        residual = base + h * ctrl - p
        slope = 2 * ((1 - t) * (ctrl - p[0]) + t * (p[-1] - ctrl))
        t = np.clip(
            t
            - (residual * slope).sum(axis=1, keepdims=True)
            / np.maximum(1e-16, (slope**2).sum(axis=1, keepdims=True)),
            0,
            1,
        )
    return ctrl, float(np.linalg.norm(residual, axis=1).max())


def arc_fit(p):
    # Normal displacement from the chord peaks at t=1/2 for a quadratic.
    q, err = quadratic(p)
    dx, dy = p[-1] - p[0]
    length = float(np.hypot(dx, dy))
    height = float((q - p[0]) @ np.array([-dy, dx]) / (2 * length))
    return q, err, height, length


def references(snapshot, excluded):
    for k, row in read(snapshot / "results.json").items():
        if k in excluded or row["state"] != "通过":
            continue
        folder = Path(row["folder"])
        qa = read(folder / "detail" / f"{k}-qa.json")
        raw = (folder / "glyphs" / f"{k}.json").read_bytes()
        verdict = qa["verdict"]
        if (
            verdict["verdict"] != "machine_pass"
            or digest(raw) != verdict["glyph_sha256"]
        ):
            raise ValueError(f"{k} 成稿与验收版本不符")
        strokes = json.loads(raw)["strokes"]
        for a in qa["shape_checks"]:
            v = a.get("features")
            if a["name"] == "横" and v and v[2] == "有" and v[4] == "无":
                yield k, a["stroke"], strokes[a["stroke"] - 1]


def descending_edge(path):
    # No assumptions about head coverage, rail inclination or the left cap.
    loops = parse(path)
    if len(loops) != 1 or len(loops[0][0]) < 3:
        return None
    poly = Polygon(loops[0][0])
    if not poly.is_valid or not poly.area:
        return None
    p = np.array(orient(poly, sign=-1).exterior.coords[:-1])
    p = np.roll(p, -int(p[:, 1].argmax()), axis=0)
    edge = p[: int(p[:, 0].argmax()) + 1]
    if len(edge) < 2:
        return None
    step = np.diff(edge, axis=0)
    tol = 1e-7 * np.linalg.norm(edge[-1] - edge[0])
    if step[:, 0].min() < -tol or step[:, 1].max() > tol:
        return None
    return edge


def distribution(values):
    if len(values) < 4 or not np.isfinite(values).all():
        raise ValueError("缺少有效的微弧样本，无法估算四分位距")
    q1, median, q3 = map(float, np.quantile(values, [0.25, 0.5, 0.75]))
    return {"q1": q1, "median": median, "q3": q3, "upper": q3 + 3 * (q3 - q1)}


def flank_geometry(points, segments=None):
    """Measure displacement from ONE chord, preserving all original joins."""
    if segments is None:
        segments = sampled_segments(points)
    tolerance = JOIN_TOLERANCE
    if not segments:
        raise ValueError("下降边长度为零")
    start = segments[0].a
    chord = segments[-1].b - start
    length = abs(chord)
    if not length:
        raise ValueError("下降边折返")
    heights = [0.0]
    valid = True
    for s in segments:
        h0, h1 = (cross(chord, z - start) / length for z in (s.a, s.b))
        heights.append(h1)
        if s.c is not None:
            hc = cross(chord, s.c - start) / length
            # Extremum of the signed normal displacement of this segment.
            den = h0 - 2 * hc + h1
            if den and 0 < (t := (h0 - hc) / den) < 1:
                heights.append((1 - t) ** 2 * h0 + 2 * t * (1 - t) * hc + t * t * h1)
        for tangent in (s.tangent(), s.tangent(True)):
            valid &= (
                tangent.real >= 0 and tangent.imag <= 0 and angle(tangent, chord) <= 15
            )
    turns = []
    for prev, nxt in itertools.pairwise(segments):
        if abs(prev.b - nxt.a) > EPS:
            raise ValueError("下降边不连续")
        turns.append(angle(prev.tangent(True), nxt.tangent()))
    height = max(map(abs, heights))
    return {
        "sagitta": height,
        "span": length,
        "bow": height / length,
        "outward": min(heights) >= -length * 1e-7,
        "segments": len(segments),
        "joinAngles": turns,
        "maxTurn": max(turns, default=0.0),
        "turnLimit": tolerance,
        "smooth": all(t <= tolerance for t in turns),
        "directed": valid,
    }


def calibrate(samples):
    n = invalid = nonpositive = poor = 0
    valid = []
    for k, i, path in samples:
        n += 1
        edge = descending_edge(path)
        if edge is None:
            invalid += 1
            continue
        try:
            segments = edge_segments(path, edge)
            m = flank_geometry(edge, segments)
        except ValueError:
            invalid += 1
            continue
        if not m["outward"] or m["bow"] <= 1e-7:
            # Straight edges are valid but cannot teach a curvature limit.
            nonpositive += 1
        elif not m["smooth"] or not m["directed"]:
            poor += 1
        else:
            valid.append((m["bow"], f"{k}-{i}"))
    stats = distribution([bow for bow, _ in valid])
    return dict(
        **stats,
        total=n,
        invalid=invalid,
        nonpositive=nonpositive,
        poor=poor,
        joinTolerance=JOIN_TOLERANCE,
        used=len(valid),
        above=[(key, bow) for bow, key in valid if bow > stats["upper"]],
    )


def measure(parts, *, max_bow, segments=None):
    width = float(parts[0][0, 1] - parts[4][-1, 1])
    if width <= 0:
        raise ValueError("无有效笔宽")
    results = [
        measure_edge(i, p, width, max_bow, segments=segments if i == 2 else None)
        for i, p in enumerate(parts)
    ]
    return {"width": width, "edges": results, "ok": all(e["ok"] for e in results)}


def measure_edge(i, p, width, max_bow, *, segments=None):
    """Measure a full edge or a contiguous exposed portion in the same frame."""
    step = np.diff(p, axis=0)
    dx, dy = v = p[-1] - p[0]
    length = np.linalg.norm(v)
    angle = np.degrees(np.arctan2(dy, dx))
    axis = v / length
    off = abs((p - p[0]) @ np.array([-dy, dx])) / length
    bend = float(off.max())
    moves = step @ axis
    forward = bool((moves >= -1e-7 * width).all())
    direction = (
        abs(angle) <= 1,
        20 <= angle <= 75,
        -70 <= angle <= -15,
        dx < 0 and dy < 0,
        abs(angle) >= 179,
        abs(angle - 90) <= 40,
    )[i]
    err = bend
    ctrl = None
    arc = {}
    limit = 0.02
    if i == 3:
        q, err = quadratic(p)
        ctrl = q.tolist()
        # Convex return towards a level bottom, never a bevel or a cusp.
        turns = np.diff(np.unwrap(np.arctan2(step[:, 1], step[:, 0])))
        direction &= (step <= 1e-7 * width).all() and bend > 0.035 * width
        direction &= abs(q[1] - p[-1, 1]) < 0.12 * width
        direction &= (turns < np.radians(2)).all()
        limit = 0.035
    else:
        # Enforce direction locally too. A short spike can hide in a
        # small global residual even if the local tangent turns sharply.
        local = abs(step @ np.array([-axis[1], axis[0]]))
        direction &= (
            local <= np.maximum(0, moves) * np.tan(np.radians(15)) + 1e-7 * width
        ).all()
        if i == 2:
            arc = flank_geometry(p, segments)
            direction &= arc["directed"] and arc["smooth"] and arc["outward"]
            arc["maxBow"] = max_bow
            arc["lineOK"] = bool(forward and direction and arc["bow"] <= 1e-7)
            # Normalize the whole edge by its chord, independent of rail width.
            err = arc["sagitta"]
            limit = max_bow
    return {
        "points": p.round(5).tolist(),
        "ctrl": ctrl,
        "angle": float(angle),
        "deviation": err,
        "chord": bend,
        "fraction": arc["bow"] if i == 2 else err / width,
        "limit": limit,
        "ok": bool(
            forward
            and direction
            and (arc["bow"] <= limit if i == 2 else err <= limit * width)
        ),
        **arc,
    }


def analyze(points, *, max_bow, path=None):
    parts = split(points)
    return measure(
        parts, max_bow=max_bow, segments=edge_segments(path, parts[2]) if path else None
    )


def study(rows, *, max_bow):
    data = []
    for row in rows:
        for i in (2, 3):
            s = row["s"][i]
            loops = parse(s)
            if len(loops) != 1:
                raise ValueError("多个轮廓")
            a = row["a"][i]
            data.append(
                dict(
                    key=row["k"] + "-" + str(i + 1),
                    raw=s,
                    context=row["s"][:10],
                    cut=row["cut"],
                    local=a["local"],
                    reason=a["reason"],
                    **analyze(loops[0][0], max_bow=max_bow, path=s),
                )
            )
    return data


def controls(row):
    """Known edits to a copy of the contour. Include a blind spot on purpose."""
    original = [np.array(e["points"]) for e in row["edges"]]
    w = row["width"]
    cases = []
    for kind, title, why in [
        ("slant", "倾斜左端", "左端改成斜直线，仍符合定义。"),
        ("notch", "上缘缺口", "上边局部内凹，违反水平直线。"),
        ("burr", "下缘毛刺", "下边增加细小尖角，违反水平直线。"),
        ("bevel", "圆尾削平", "右下弧改成直线。拟合误差虽小，回收弧度不足。"),
        (
            "short",
            "左侧截短",
            "人为去掉上边左侧 40% 对应的墨区。六边仍合格，只有对照原字和邻笔才能识别缺墨。",
        ),
    ]:
        edges = [p.copy() for p in original]
        if kind in ("slant", "short"):
            delta = 0.4 * (edges[0][-1, 0] - edges[0][0, 0])
            if kind == "short":
                edges[0][0, 0] += delta
            edges[4][-1, 0] += delta if kind == "short" else w * 0.32
            edges[5] = np.array([edges[4][-1], edges[0][0]])
        elif kind == "bevel":
            edges[3] = edges[3][[0, -1]]
        else:
            i = 0 if kind == "notch" else 4
            a, b = edges[i][[0, -1]]
            mid = (a + b) / 2
            dx = np.array([w * (0.33 if i == 0 else -0.09), 0])
            edges[i] = np.array([a, mid - dx, mid - [0, 0.22 * w], mid + dx, b])
        cases.append(
            dict(
                kind=kind,
                title=title,
                why=why,
                **analyze(
                    np.vstack([p[:-1] for p in edges]),
                    max_bow=row["edges"][2]["maxBow"],
                ),
            )
        )
    return cases


def write_page(rows, stats):
    data = study(rows, max_bow=stats["upper"])
    for row in data:
        row["controls"] = controls(row)
    page = Path(__file__).with_suffix(".html").read_text()
    for name, value in (("STUDY", data), ("STATS", stats)):
        page = page.replace(
            "/*" + name + "*/",
            json.dumps(
                value, separators=(",", ":"), ensure_ascii=False, allow_nan=False
            ),
        )
    (PAGE / "hair-edges.html").write_text(page)
    print(sum(x["ok"] for x in data), "/", len(data))


def cohort():
    rows = json.loads((PAGE / "r10.js").read_text().split("=", 1)[1])
    return [row for row in rows if row["g"] == 1]


if __name__ == "__main__":
    rows = cohort()
    snapshot = Path("build/dual_current").resolve(strict=True)
    stats = calibrate(references(snapshot, {row["k"] for row in rows}))
    stats["snapshot"] = snapshot.name
    print(stats)
    write_page(rows, stats)
