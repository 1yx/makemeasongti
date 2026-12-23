"""Independent cross-font checks on final Song output. No generation guides."""

import base64
import hashlib
import json
from pathlib import Path
import subprocess

import cv2 as cv
import numpy as np
from shapely.geometry import LineString

SIZE = 144
SPAN = 124


def kai_medians(raw, row, patches):
    """Versioned corrections apply only to the independent comparison copy."""
    lines = row["medians"]
    patch = patches.get(row["character"])
    if patch is None:
        return lines
    a, b = patch["swap"]
    if (hashlib.sha256(raw.rstrip(b"\r\n")).hexdigest() != patch["sha256"]
            or not 1 <= a < b <= len(lines)):
        return None  # Missing comparison evidence forces order review.
    corrected = lines.copy()
    corrected[a-1], corrected[b-1] = lines[b-1], lines[a-1]
    return corrected


def references(chars):
    wanted = set(chars)
    kai = {}
    src = Path("vendor/makemeahanzi/graphics.txt")
    if src.is_file():
        patches = json.loads(Path("data/kai-patches.json").read_text())
        with src.open("rb") as f:
            for line in f:
                row = json.loads(line)
                k = row["character"]
                if k in wanted:
                    kai[k] = kai_medians(line, row, patches)
    masks = json.loads(subprocess.check_output(["node", "engine/heiti.mjs", chars]))
    return kai, masks


def sample(line):
    p = np.asarray(line, float)
    s = np.r_[0, np.linalg.norm(np.diff(p, axis=0), axis=1).cumsum()]
    t = np.linspace(0, s[-1], 32)
    return np.stack([np.interp(t, s, col) for col in p.T], axis=1)


def normalize(lines):
    a = np.vstack(lines)
    lo, hi = a.min(0), a.max(0)
    # Preserve a narrow axis (e.g. 一), and scale the two full axes separately.
    scale = np.maximum(hi - lo, max((hi - lo).max() * 0.55, 1))
    return (np.stack([sample(m) for m in lines]) - (lo + hi) / 2) / scale


def assignment(cost):
    """Hungarian algorithm. Return assigned column per row of a square cost matrix."""
    n = len(cost)
    u, v, p, prev = [[0] * (n + 1) for _ in range(4)]
    for i in range(1, n + 1):
        p[0] = i
        j = 0
        used = set()
        mins = [float("inf")] * (n + 1)
        while p[j]:
            used.add(j)
            r = p[j]
            delta = float("inf")
            for k in range(1, n + 1):
                if k in used:
                    continue
                d = cost[r - 1][k - 1] - u[r] - v[k]
                if d < mins[k]:
                    mins[k], prev[k] = d, j
                if mins[k] < delta:
                    delta, nxt = mins[k], k
            for k in range(n + 1):
                if k in used:
                    u[p[k]] += delta
                    v[k] -= delta
                else:
                    mins[k] -= delta
            j = nxt
        while j:
            p[j] = p[prev[j]]
            j = prev[j]
    result = [0] * n
    for j in range(1, n + 1):
        result[p[j] - 1] = j - 1
    return result


def compare_lines(song, kai):
    a, b = normalize(song), normalize(kai)

    def distances(target):
        delta = a[:, None, :, :] - target[None, :, :, :]
        pos = np.linalg.norm(delta, axis=-1).mean(-1)
        shape = np.linalg.norm(delta - delta.mean(axis=2, keepdims=True), axis=-1).mean(
            -1
        )
        return pos + 0.75 * shape

    fwd, rev = distances(b), distances(b[:, ::-1])
    dist = np.minimum(fwd, rev)
    n = max(len(a), len(b))
    matrix = np.full((n, n), 1.0)
    matrix[: len(a), : len(b)] = dist
    match = assignment(matrix.tolist())[: len(a)]
    rows = []
    for i, j in enumerate(match):
        if j >= len(b):
            rows.append(dict(stroke=i + 1, ref=None))
            continue
        s, t = a[i], b[j]
        x, y = s[-1] - s[0], t[-1] - t[0]
        cosine = float(x @ y / max(1e-8, np.linalg.norm(x) * np.linalg.norm(y)))
        alt = min(np.delete(dist[i], j), default=1.0)
        rows.append(
            dict(
                stroke=i + 1,
                ref=j + 1,
                forward=round(float(fwd[i, j]), 4),
                reverse=round(float(rev[i, j]), 4),
                cos=round(cosine, 3),
                margin=round(float(alt - dist[i, j]), 4),
                gain=round(float(dist[i, i] - dist[i, j]), 4) if i < len(b) else None,
            )
        )
    return rows


# Zhang-Suen thinning. Count transitions around the 8-neighbour ring to avoid
# counting diagonal neighbours of a junction as additional branches.
_bits = np.arange(256)[:, None] >> np.arange(8) & 1
_degree = ((_bits == 0) & (np.roll(_bits, -1, axis=1) == 1)).sum(1)
_n, _e, _s, _w = _bits[:, ::2].T
_core = (_degree == 1) & (_bits.sum(1) >= 2) & (_bits.sum(1) <= 6)
_luts = [
    (_core & (a * b * c == 0) & (b * c * d == 0)).astype("uint8")
    for a, b, c, d in [(_n, _e, _s, _w), (_s, _w, _n, _e)]
]
_kernel = np.array([[128, 1, 2], [64, 0, 4], [32, 16, 8]], np.float32)


def topology(mask):
    def components(a, area=1):
        stats = cv.connectedComponentsWithStats(a, 8)[2]
        return int((stats[1:, cv.CC_STAT_AREA] >= area).sum())

    x = mask.copy()

    def code():
        return cv.filter2D(x, -1, _kernel, borderType=cv.BORDER_CONSTANT)

    for _ in range(SIZE):
        old = x.sum()
        for lut in _luts:
            x &= 1 - cv.LUT(code(), lut)
        if x.sum() == old:
            break
    degree = cv.LUT(code(), _degree.astype("uint8")) * x
    return dict(
        parts=components(mask, 10),
        holes=components(1 - mask, 14) - 1,
        ends=components((degree == 1).astype("uint8")),
        junctions=components((degree >= 3).astype("uint8")),
    )


def fit_mask(mask):
    x, y, w, h = cv.boundingRect(mask)
    if not w or not h:
        return None
    scale = SPAN / max(w, h)
    w1, h1 = max(1, round(w * scale)), max(1, round(h * scale))
    a = np.zeros((SIZE, SIZE), np.uint8)
    i, j = (SIZE - h1) // 2, (SIZE - w1) // 2
    a[i : i + h1, j : j + w1] = cv.resize(
        mask[y : y + h, x : x + w], (w1, h1), interpolation=cv.INTER_NEAREST
    )
    return a


def comparison_masks(lines, encoded):
    raw = cv.imdecode(
        np.frombuffer(base64.b64decode(encoded), np.uint8), cv.IMREAD_GRAYSCALE
    )
    ref = fit_mask((raw < 128).astype("uint8"))
    if ref is None:
        return None
    a = np.vstack(lines)
    lo, hi = a.min(0), a.max(0)
    scale = (SPAN - 7) / max((hi - lo).max(), 1)
    song = np.zeros_like(ref)
    for line in lines:
        xy = (np.array(line) - (lo + hi) / 2) * [scale, -scale] + SIZE / 2
        cv.polylines(song, [np.rint(xy).astype("int32")], False, 1, 6)
    return fit_mask(song), ref


def compare_shape(lines, encoded):
    masks = comparison_masks(lines, encoded)
    if masks is None:
        return None
    song, ref = masks

    def diff(a, b):
        d = cv.distanceTransform(1 - b, cv.DIST_L2, 5)[a > 0]
        return [round(float(x), 2) for x in (d.mean(), np.percentile(d, 98), d.max())]

    return dict(
        iou=round(float((song & ref).sum() / (song | ref).sum()), 3),
        extra=diff(song, ref),
        missing=diff(ref, song),
        song=topology(song),
        heiti=topology(ref),
    )


def unsupported_extents(lines, polys):
    # Compare the stroke's own ink to its centerline. A wide serif alone can add
    # about 100 units at a tip. Retain larger discrepancies for localization.
    extents = []
    for i, (line, poly) in enumerate(zip(lines, polys)):
        if poly.is_empty:
            continue
        left, bottom, right, top = poly.bounds
        x, y = np.asarray(line).T
        gap = max(x.min() - left, y.min() - bottom, right - x.max(), top - y.max())
        if gap > 100:
            extents.append(dict(stroke=i + 1, gap=round(float(gap), 1)))
    return extents


def retraced_end(trace):
    # A long return along the same path leaves the reconstructed silhouette unchanged.
    if trace.length < 240:
        return False
    from shapely.ops import substring

    earlier = substring(trace, 0, trace.length - 170)
    # Allow a return along the other half of a broad stroke. Parallel
    # forward segments must not trigger this rule.
    tail = [trace.interpolate(trace.length - d) for d in (0, 30, 60, 90, 120)]
    if any(earlier.distance(p) > 40 for p in tail):
        return False
    positions = [earlier.project(p) for p in tail]
    return all(20 <= b - a <= 40 for a, b in zip(positions, positions[1:]))


def frame_gaps(lines, polys, sequence):
    # Measure the inside faces of 口 above the contact, where the bottom stroke
    # cannot distort the measurement. Coordinates are y-up in font units.
    gaps = []
    for i in range(2, len(sequence)):
        if [tuple(t) for t in sequence[i - 2 : i + 1]] != [
            ("竖", "口", 0),
            ("横折", "口", 1),
            ("横", "口", 2),
        ]:
            continue
        a, b = lines[i][0], lines[i][-1]
        left, right, bottom = polys[i - 2 : i + 1]
        if any(p.is_empty for p in (left, right, bottom)) or abs(a[1] - b[1]) > 4:
            continue
        y = bottom.bounds[3] + 12
        if y + 12 >= lines[i - 1][0][1] - 20:
            continue
        limits = []
        for level in [y, y + 12]:
            cross = LineString([(-1024, level), (2048, level)])
            l = left.intersection(cross)
            r = right.intersection(cross)
            if (
                l.geom_type != "LineString"
                or r.geom_type != "LineString"
                or l.is_empty
                or r.is_empty
            ):
                break
            limits.append((l.bounds[2], r.bounds[0]))
        if len(limits) != 2 or max(abs(x - y) for x, y in zip(*limits)) > 2:
            continue
        x0, x1 = limits[0]
        if x1 - x0 < 50:
            continue
        start, end = round(a[0] - x0, 1), round(x1 - b[0], 1)
        if max(start, end) > 12:
            gaps.append(dict(stroke=i + 1, start=start, end=end))
    return gaps


def measure_quad(glyph, kai, heiti, polys, sequence=()):
    lines = glyph["medians"]
    if not lines or any(
        len(m) < 2 or not np.isfinite(m).all() or np.ptp(m, axis=0).max() < 1
        for m in lines
    ):
        return dict(invalid=True)
    outside = []
    retraced = []
    for i, (m, region) in enumerate(zip(lines, polys)):
        trace = LineString(m)
        if retraced_end(trace):
            retraced.append(i + 1)
        if region.is_empty or region.covers(trace):
            continue
        length = trace.difference(region.buffer(2)).length
        if length > 0:
            outside.append(
                dict(
                    stroke=i + 1,
                    length=round(length, 1),
                    ratio=round(length / max(trace.length, 1), 3),
                )
            )
    return dict(
        frame_gaps=frame_gaps(lines, polys, sequence),
        extents=unsupported_extents(lines, polys),
        strokes=len(lines),
        ref_count=len(kai or []),
        pairs=compare_lines(lines, kai)
        if kai and all(len(x) >= 2 for x in kai)
        else [],
        shape=compare_shape(lines, heiti) if heiti else None,
        outside=outside,
        retraced=retraced,
    )


def decide(m):
    """Only independent same-font evidence can block. Cross-font discrepancies request review."""
    issues = []

    def add(axis, strokes, detail, block=False):
        issues.append(dict(axis=axis, strokes=strokes, detail=detail, block=block))

    if m.get("invalid"):
        add("structure", [], "中线缺失或退化", True)
        return issues
    if not m["pairs"]:
        add("order", [], "楷体补丁与原始记录不符" if m.get("kai_patch_mismatch") else "缺少可用的楷体中线，无法核对笔顺和方向")
    elif m["strokes"] != m["ref_count"]:
        add(
            "order",
            [],
            f"宋体 {m['strokes']} 笔，楷体 {m['ref_count']} 笔，需确认对应关系",
        )
    for p in m["pairs"]:
        i, j = p["stroke"], p["ref"]
        if not j:
            continue
        if i != j and m["strokes"] == m["ref_count"]:
            add("order", [i], f"宋体第 {i} 笔最佳匹配楷体第 {j} 笔，需核对异序")
        if p["reverse"] + 0.005 < p["forward"] and p["cos"] < 0:
            add(
                "direction",
                [i],
                f"对照楷体第 {j} 笔，反向距离 {p['reverse']}，正向 {p['forward']}",
            )
    for gap in m.get("frame_gaps", []):
        add(
            "structure",
            [gap["stroke"]],
            f"口底横距两侧内缘，起笔 {gap['start']}、收笔 {gap['end']} 单位，检查横画是否被截短",
        )
    for i in m.get("retraced", []):
        add("structure", [i], "收笔沿已有中线折返至少 120 单位，检查重复运笔")
    for o in m["outside"]:
        if o["length"] > 12 and o["ratio"] > 0.03:
            add(
                "structure",
                [o["stroke"]],
                f"中线在本笔轮廓外延伸 {o['length']} 单位（已留 2 单位容差）",
                True,
            )
    for ext in m["extents"]:
        if ext["gap"] >= 145:
            add(
                "structure",
                [ext["stroke"]],
                f"本笔轮廓超出中线范围 {ext['gap']} 单位，检查漏段或轮廓归属",
            )
    s = m["shape"]
    if not s:
        add("structure", [], "缺少可用的黑体轮廓，无法比较结构")
    else:
        # Small gaps and junction counts depend on font weight. Require a spatial discrepancy too.
        a, b = s["song"], s["heiti"]
        topology_diff = (
            a["holes"] != b["holes"]
            or abs(a["parts"] - b["parts"]) >= 2
            or abs(a["junctions"] - b["junctions"]) >= 3
            or abs(a["ends"] - b["ends"]) >= 3
        )
        gap = max(s["missing"][1], s["extra"][1])
        suspects = [
            p["stroke"]
            for p in m["pairs"]
            if p["ref"] and min(p["forward"], p["reverse"]) > 0.30
        ]
        if (
            gap >= 22
            or (gap >= 13 and (topology_diff or suspects))
            or (s["iou"] < 0.26 and gap >= 10 and suspects)
        ):
            add(
                "structure",
                suspects,
                f"重建字与黑体轮廓偏差较大，额外 / 缺失区域距离 P98 为 {s['extra'][1]} / {s['missing'][1]}，IoU {s['iou']}",
            )
    return issues


LABELS = {"order": "笔顺对位", "direction": "运笔方向", "structure": "字形重建"}


def apply_quad(qa, m):
    v = qa["verdict"]
    if "quad_checks" in qa:
        raise ValueError("Already audited. Start from unmodified QA.")
    issues = decide(m)
    qa["quad_checks"] = dict(
        measurements=m,
        issues=issues,
        prior=v["verdict"],
        prior_blocking=list(v["blocking"]),
    )
    for item in issues:
        axis = item["axis"]
        code = "quad_" + axis
        for key in ("reasons", "blocking" if item["block"] else "soft"):
            if code not in v[key]:
                v[key].append(code)
        v["verdict"] = "needs_review"
        v["requires_review"] = True
        for stroke in item["strokes"] or [None]:
            if stroke and stroke not in v["suspect_strokes"]:
                v["suspect_strokes"].append(stroke)
            v["stroke_checks"].append(
                dict(
                    stroke=stroke,
                    rule=LABELS[axis],
                    detail=item["detail"],
                    confidence="high" if item["block"] else "medium",
                )
            )
    if issues:
        v["suspect_strokes"].sort()


def audit_batch(base, chars):
    from engine.outlines import parse, shape

    kai, heiti = references(chars)
    catalog = json.loads(Path("data/catalog.json").read_text())["characters"]
    for k in chars:
        f = base / "detail" / f"{k}-qa.json"
        if not f.exists():
            continue
        qa = json.loads(f.read_text())
        raw = (base / "glyphs" / f"{k}.json").read_bytes()
        if hashlib.sha256(raw).hexdigest() != qa["verdict"]["glyph_sha256"]:
            raise ValueError("Candidate changed since QA " + k)
        g = json.loads(raw)
        if g["char"] != k:
            raise ValueError("Character mismatch")
        polys = [shape(parse(p)) for p in g["strokes"]]
        result = measure_quad(g, kai.get(k), heiti.get(k), polys, catalog[k]["sequence"])
        if k in kai and kai[k] is None:
            result["kai_patch_mismatch"] = True
        apply_quad(qa, result)
        tmp = f.with_suffix(".quad.tmp")
        tmp.write_text(json.dumps(qa, ensure_ascii=False, separators=(",", ":")))
        tmp.replace(f)
