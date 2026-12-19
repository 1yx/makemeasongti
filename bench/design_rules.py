"""Read-only Song typeface experiments. Run from v2 with python -m bench.design_rules."""

import csv
import itertools
import json
from collections import defaultdict
from pathlib import Path

import numpy as np
from shapely.geometry import LineString, Point

from engine.admission import production_seeds, read, vetoes
from engine.outlines import parse, shape

D = Path("data")
OUT = Path("build/design_rules")
CASES = Path("build/order_validation/cases")
tables = defaultdict(list)


def add(table, *row):
    tables[table].append(row)


def save():
    for table, rows in tables.items():
        with (OUT / (table + ".csv")).open("w", encoding="utf-8-sig") as f:
            csv.writer(f).writerows(rows)


def poly(s):
    return shape(parse(s))


def production():
    atlas = json.loads(
        (D / "candidates/stroke_atlas/atlas.js").read_text().split("=", 1)[1][:-1]
    )
    pool = production_seeds(D, vetoes(D))
    for k, (file, _, src) in sorted(pool.items()):
        g = atlas["glyphs"][k]
        glyph = read(file)
        assert glyph["strokes"] == [atlas["paths"][i] for i in g["paths"]], k
        yield (
            k,
            src,
            [poly(s) for s in glyph["strokes"]],
            [np.array(m, float) for m in glyph["medians"]],
            [
                (n, *atlas["groups"][i][3])
                for (n, *_), i in zip(g["seq"], g["pathsGroups"], strict=True)
            ],
            g["seq"],
        )


def edges(p):
    for part in getattr(p, "geoms", [p]):
        pts = np.array(part.simplify(0.025).exterior.coords)
        yield from itertools.pairwise(pts)


def seats(k, ps, ms, labels):
    for i, (p, m, label) in enumerate(zip(ps, ms, labels)):
        if len(m) < 2:
            continue
        for a, b in edges(p):
            axis = int(abs(b[1] - a[1]) > abs(b[0] - a[0]))
            if abs(b[1 - axis] - a[1 - axis]) > 0.05 or abs(b[axis] - a[axis]) < 16:
                continue
            side = 1 - axis
            for t, u in [(0, 1), (-1, -2)]:
                sign = np.sign(m[t, side] - m[u, side])
                if not sign or abs(a[side] - p.bounds[side + 2 * int(sign > 0)]) > 0.1:
                    continue
                line = LineString([a, b])
                if line.distance(Point(m[t])) > 12:
                    continue
                # Require an exterior neighbor across the entire cut, including both ends.
                v = np.eye(2)[side] * sign
                probe = LineString([a + v, b + v])
                best = max(
                    (
                        (probe.intersection(q).length / line.length, j)
                        for j, q in enumerate(ps)
                        if j != i and q.distance(line) < 0.3
                    ),
                    default=(0, -1),
                )
                ratio, j = best
                if ratio < 0.01:
                    continue
                mode = (
                    "完整"
                    if ratio >= 0.98
                    and line.difference(ps[j].boundary.buffer(0.3)).length <= 0.6
                    else "局部"
                )
                add(
                    "seat",
                    k,
                    i + 1,
                    label[0],
                    ("上下" if not axis else "右左")[int(sign < 0)],
                    "头" if t == 0 else "尾",
                    label[2 if t == 0 else 3],
                    mode,
                    j + 1,
                    round(ratio, 4),
                    round(line.length, 2),
                )


def profile(p, m):
    line = LineString(m)
    if line.length < 30:
        return
    # Use a local tangent. Count only the connected chord containing the median.
    w = []
    for s in np.linspace(0.12, 0.88, 17):
        d = s * line.length
        c = np.array(line.interpolate(d).coords[0])
        v = (
            np.array(line.interpolate(d + 3).coords[0])
            - line.interpolate(d - 3).coords[0]
        )
        normal = np.array([-v[1], v[0]]) * 160 / max(0.01, np.linalg.norm(v))
        cut = p.intersection(LineString([c - normal, c + normal]))
        w.append(
            max(
                (
                    part.length
                    for part in getattr(cut, "geoms", [cut])
                    if part.distance(Point(c)) < 0.5
                ),
                default=0,
            )
        )
    return np.array(w)


def spike(w):
    return np.max(abs(np.diff(w, 2))) / np.median(w)


def geometry(k, ps, ms, labels):
    for i, (p, m, label) in enumerate(zip(ps, ms, labels)):
        name = label[0]
        if len(m) < 2 or name not in (
            "横",
            "竖",
            "撇",
            "捺",
            "点",
            "提",
            "横折",
            "竖折",
            "横折钩",
        ):
            continue
        w = profile(p, m)
        if w is None or w.min() < 2:
            continue
        if name in ("撇", "捺", "点", "提", "横", "竖"):
            # Physical one-sided notch and bulge along a central normal.
            line = LineString(m)
            x = np.array(line.interpolate(0.5, normalized=True).coords[0])
            tangent = np.subtract(
                line.interpolate(0.55, normalized=True).coords[0],
                line.interpolate(0.45, normalized=True).coords[0],
            )
            v = np.array([-tangent[1], tangent[0]]) / max(0.01, np.linalg.norm(tangent))
            hit = p.intersection(LineString([x, x + v * 160]))
            r = max(
                (
                    a.length
                    for a in getattr(hit, "geoms", [hit])
                    if a.distance(Point(x)) < 0.01
                ),
                default=0,
            )
            scores = []
            for op in (p.difference, p.union):
                disk = Point(x + v * r).buffer(0.30 * w[8])
                altered = profile(op(disk), m)
                scores.append(round(spike(altered), 4) if altered.min() > 1 else "")
            add(
                "width",
                k,
                i + 1,
                name,
                label[1],
                round(spike(w), 4),
                *scores,
                round(w[8], 2),
                round(p.centroid.x, 1),
                round(p.centroid.y, 1),
            )
        if name in ("横折", "竖折", "横折钩"):
            # Segment by the inner right angle of the median, not its arc length midpoint.
            h = name != "竖折"
            corner = np.argmax(
                (m[:, 0] if h else -m[:, 0]) + (m[:, 1] if h else -m[:, 1])
            )
            if not 0 < corner < len(m) - 1:
                continue
            a, b = profile(p, m[: corner + 1]), profile(p, m[corner:])
            if a is None or b is None:
                continue
            wa, wb = np.median(a[4:11]), np.median(b[4:10])
            if min(wa, wb) < 2:
                continue
            dx, dy = m[corner] - m[0]
            ex, ey = m[-1] - m[corner]
            angle = np.degrees(np.arctan2(abs(dx * ey - dy * ex), dx * ex + dy * ey))
            # Ink beyond the two intersecting straight bands near the corner.
            q = (
                np.array([m[corner, 0], m[0, 1]])
                if h
                else np.array([m[0, 0], m[corner, 1]])
            )
            region = p.intersection(Point(q).buffer(max(wa, wb) * 1.6))
            if region.is_empty:
                continue
            excess = (
                max(region.bounds[2] - q[0] - wb / 2, region.bounds[3] - q[1] - wa / 2)
                if h
                else max(
                    q[0] - region.bounds[0] - wa / 2, q[1] - region.bounds[1] - wb / 2
                )
            )
            add(
                "fold",
                k,
                i + 1,
                name,
                label[1],
                round(wa, 2),
                round(wb, 2),
                round(angle, 2),
                round(excess / max(wa, wb), 3),
            )


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    add(
        "seat",
        "字",
        "笔",
        "笔名",
        "方向",
        "端",
        "衬线",
        "贴合",
        "邻笔",
        "接触率",
        "切面长",
    )
    add("width", "字", "笔", "笔名", "形态", "原", "缺口", "外凸", "宽", "x", "y")
    add("fold", "字", "笔", "笔名", "形态", "前", "后", "角度", "折外伸")
    for z, (k, src, ps, ms, labels, seq) in enumerate(production()):
        seats(k, ps, ms, labels)
        geometry(k, ps, ms, labels)
        if z % 300 == 0:
            print(z, k, flush=True)
            save()
    save()
