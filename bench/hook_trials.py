"""Offline 竖折折钩 reference study. Run with PYTHONPATH=.:engine python -m bench.hook_trials.

Input is the round-nine frozen bank, final glyphs and pinned review archives.
Reference fits are never used to decide acceptance.
"""

import json
from collections import Counter
from functools import lru_cache
from pathlib import Path

import numpy as np
from shapely.geometry import LineString, Polygon
from shapely.geometry.polygon import orient

from bench.rejected_report import CASES, rejected_paths
from engine.admission import production_seeds, read, vetoes
from engine.contour_model import hook_bar as bar
from engine.contour_model import hook_frame as normalize
from engine.contour_model import hook_segments as segment
from engine.outline_gate import OutlineGate
from engine.outlines import parse, shape
from engine.template_priority import explicit_confirmation

BASE = Path("build/dual_round9")
DATA = Path("data")
NAME = "竖折折钩"


def compare_factory(gate):
    @lru_cache(None)
    def donor(j):
        src = gate.originals.get(str(j))
        p, r = (
            normalize(shape(parse(src[0])))
            if src
            else (gate.records[j][0], gate.ratios[j])
        )
        return segment(p, gate.labels[j][2][1] == "无"), r, bar(p)

    def compare(k, v, g):
        p, ratio = normalize(g)
        goal = Polygon(p)
        y = bar(p)
        pool = gate.independent(k, NAME, v)
        ids = gate.nearest(pool, g)
        if len(ids) != 5:
            return {"skip": "不足五字"}
        before = Polygon(gate.model(ids, v[0])[0])

        def cost(j, target):
            _, r, h = donor(j)
            return (np.log(r / ratio) / 0.2) ** 2 + (
                0 if target is None else ((h - target) / 0.02) ** 2
            )

        def model(js, target):
            d = np.array([cost(j, target) for j in js])
            w = np.exp(-0.5 * (d - d.min()))
            w /= w.sum()
            poly = Polygon(np.average([donor(j)[0] for j in js], axis=0, weights=w))
            if not poly.is_valid:
                raise ValueError("invalid fit")
            return poly, w

        c, w = model(ids, None)
        selected = ids
        plus = c
        if y is not None:
            eligible = []
            for j in pool:
                try:
                    if donor(j)[2] is not None:
                        eligible.append(j)
                except (ValueError, IndexError):
                    continue
            unique = {}
            for j in sorted(eligible, key=lambda j: cost(j, y)):
                unique.setdefault(gate.labels[j][0], j)
            if len(unique) >= 5:
                selected = list(unique.values())[:5]
                plus, w = model(selected, y)
            else:
                y = None

        def iou(q):
            return round(100 * (goal & q).area / (goal | q).area, 3)

        return {
            "scores": [iou(q) for q in (before, c, plus)],
            "bar": y,
            "weights": w.tolist(),
            "sel": [gate.labels[j][0] + str(gate.labels[j][-1]) for j in selected],
            "new": np.asarray(plus.exterior.coords).round(2).tolist(),
        }

    return compare


def islands(parts, lines):
    for j, (p, l) in enumerate(zip(parts, lines)):
        if p.geom_type != "Polygon" or not l.length:
            continue
        width = p.area / l.length
        d = width * 0.08
        inset = p.buffer(-d)
        for q in getattr(inset, "geoms", []):
            if q.area < 0.12 * width**2 or q.distance(l) < 0.24 * width:
                continue
            for i, t in enumerate(parts):
                if i == j or t.distance(q) > d + 0.1:
                    continue
                shared = p.boundary.intersection(t.boundary).intersection(
                    q.buffer(d + 0.5)
                )
                if shared.length < width * 0.55:
                    continue
                if q.centroid.distance(lines[i]) >= q.centroid.distance(l):
                    continue
                yield i + 1, j + 1, list(q.exterior.coords), q.area, shared.length


def inspect(path, line, markers):
    g = shape(parse(path))
    if g.geom_type != "Polygon" or g.interiors or not g.is_valid:
        return "轮廓断裂或孔洞"
    if len(line) < 2:
        return "缺中线"
    m = LineString(line)
    a = np.array(
        [
            m.interpolate(i, normalized=True).distance(g.boundary)
            for i in np.linspace(0.05, 0.95, 41)
        ]
    )
    r = max(3, np.median(a))
    flags = []
    if m.difference(g.buffer(2)).length > r * 0.5:
        flags.append("中线越界")
    p = np.asarray(orient(g, 1).simplify(1.0).exterior.coords)[:-1]
    u, v = np.roll(p, 1, 0) - p, np.roll(p, -1, 0) - p
    chord = v - u
    length = np.linalg.norm(chord, axis=1)
    direction = chord / length[:, None]
    height = np.abs(u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]) / length
    left = u - np.roll(p, 2, 0) + p
    right = np.roll(p, -2, 0) - p - v

    def align(vec):
        return (vec * direction).sum(1) / np.linalg.norm(vec, axis=1)

    mask = (
        (align(left) > 0.94)
        & (align(right) > 0.94)
        & (length < 2.6 * r)
        & (height > 0.26 * r)
        & (height > 0.23 * length)
    )
    markers.extend(p[mask].tolist())
    if mask.any():
        flags.append("笔缘孤立突变")
    return "、".join(flags)


def inputs(catalog):
    results = read(BASE / "results.json")

    def names(k):
        return [row[0] for row in catalog[k]["sequence"]]

    for k, row in results.items():
        if NAME not in names(k):
            continue
        f = Path(row["folder"]) / "glyphs" / f"{k}.json"
        if f.exists():
            yield "round", k, names(k), read(f), None
    for k, (p, _, kind) in production_seeds(DATA, vetoes()).items():
        if k not in catalog or kind != "human":
            continue
        if p.parent.name == "reviewed":
            v = read(DATA / "reviews" / f"{ord(k):x}.json")
            if v["decision"] != "reviewed_pass" and not explicit_confirmation(v):
                continue
        yield "human", k, names(k), read(p), None
    atlas = json.loads(
        (DATA / "candidates/stroke_atlas/atlas.js").read_text().split("=", 1)[1][:-1]
    )
    pending = read(DATA / "dimension-reviews/dim3.json")["rejected"]
    records = read(DATA / "rejected/index.json")
    for k, slots in CASES.items():
        if not slots:
            continue
        paths, lines = rejected_paths(
            k, records.get(k), atlas, pending, with_lines=True
        )
        if not lines:
            raise ValueError("missing archived medians")
        yield "history", k, names(k), {"strokes": paths, "medians": lines}, slots


def run():
    read_catalog = read(Path("build/gsc_overlap7917/extended/data/catalog.json"))[
        "characters"
    ]
    results = read(BASE / "results.json")
    gate = OutlineGate(BASE / "round09/outline-bank.npz", "")
    compare = compare_factory(gate)
    for group, k, names, g, slots in inputs(read_catalog):
        indices = [
            i
            for i, n in enumerate(names)
            if (
                n == NAME
                if group == "round"
                else ("折" in n or "钩" in n) and (slots is None or i + 1 in slots)
            )
        ]
        if not indices:
            continue
        parts = [shape(parse(p)) for p in g["strokes"]]
        lines = [LineString(l) for l in g["medians"]]
        contacts = list(islands(parts, lines))
        for i in indices:
            markers = []
            alerts = inspect(g["strokes"][i], g["medians"][i], markers)
            neighbors = [
                (j, q, g["strokes"][j - 1], g["medians"][j - 1])
                for slot, j, q, _, _ in contacts
                if slot == i + 1
            ]
            row = {
                "group": group,
                "k": k,
                "i": i + 1,
                "markers": markers,
                "neighbors": neighbors,
                "alerts": alerts,
            }
            if names[i] == NAME:
                poly = parts[i]
                ink_file = (
                    Path("build/gsc_overlap7917/extended/data/font-inputs")
                    / f"{ord(k):x}.json"
                )
                ink = shape(
                    parse(
                        read(
                            ink_file
                            if ink_file.exists()
                            else DATA / "font-inputs" / ink_file.name
                        )["path"]
                    )
                )
                seq = read_catalog[k]["sequence"]
                check = gate.check(k, seq, parts, [], g["medians"], ink)[i]
                vec = check.get("features")
                row.update(
                    n=NAME,
                    v=vec,
                    path=g["strokes"][i],
                    reason=check.get("reason"),
                    state=results[k]["state"] if group == "round" else "",
                )
                if vec and poly.geom_type == "Polygon" and not poly.interiors:
                    try:
                        row.update(compare(k, vec, poly))
                    except (IndexError, ValueError) as err:
                        row["skip"] = str(err)
                else:
                    row["skip"] = "缺少分类或轮廓异常"
            yield row


if __name__ == "__main__":
    result = list(run())
    out = Path("build/compound")
    out.mkdir(parents=True, exist_ok=True)
    (out / "trial.json").write_text(json.dumps(result, ensure_ascii=False))
    for group in ["round", "human", "history"]:
        a = [t for t in result if t["group"] == group]
        s = np.array([t["scores"] for t in a if "scores" in t])
        print(
            group,
            len(a),
            len(s),
            s.mean(0),
            (s > s[:, :1]).sum(0),
            Counter(t["skip"] for t in a if "skip" in t),
        )
        print(
            "Independent alerts",
            [(t["k"], t["i"]) for t in a if t["alerts"] or t["neighbors"]],
        )
