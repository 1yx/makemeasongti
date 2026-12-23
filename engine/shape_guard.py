"""Reverse checks on the final outline. No guide or chosen donor is used."""

import json
import math
from collections import defaultdict
from pathlib import Path

import cv2 as cv
import numpy as np
if __package__:
    from .admission import templates
    from .outlines import parse, shape
else:
    from admission import templates
    from outlines import parse, shape


def detours(poly):
    """Find local excursions that interrupt an otherwise smooth edge."""
    if poly.geom_type != "Polygon" or poly.is_empty:
        return
    pts = list(poly.simplify(1.2).exterior.coords)[:-1]
    n = len(pts)
    pts *= 2
    for i in range(n):
        x, y = pts[i]
        ax, ay = x - pts[i - 1][0], y - pts[i - 1][1]
        al = math.hypot(ax, ay)
        if al < 15:
            continue
        for j in range(i + 2, min(i + 7, i + n - 1)):
            u, v = pts[j]
            dx, dy = u - x, v - y
            span = math.hypot(dx, dy)
            if not 15 < span < 115 or ax * dx + ay * dy < 0.978 * span * al:
                continue
            bx, by = pts[j + 1][0] - u, pts[j + 1][1] - v
            bl = math.hypot(bx, by)
            if bl < 15 or bx * dx + by * dy < 0.978 * span * bl:
                continue
            height = max(
                abs((a - x) * dy - (b - y) * dx) / span for a, b in pts[i + 1 : j]
            )
            if 16 < height < 220 and height > span * 0.38:
                yield dict(depth=round(height, 1), seam=[[x, y], [u, v]])


def encode(p):
    x, y, X, Y = p.bounds
    w, h = X - x, Y - y
    canvas = np.zeros((48, 48), np.uint8)
    scale = np.array([45 / max(w, 1), 45 / max(h, 1)])
    loops = [
        np.rint((np.asarray(r.coords) - [x, y]) * scale * 8 + 8).astype(np.int32)
        for r in [p.exterior, *p.interiors]
    ]
    cv.fillPoly(canvas, loops, 255, shift=3)
    return cv.resize(canvas, (24, 24), interpolation=cv.INTER_AREA).flatten(), math.log(
        max(w, 1) / max(h, 1)
    )


def main_parts(p):
    parts = [p] if p.geom_type == "Polygon" else getattr(p, "geoms", [])
    return sorted(
        (g for g in parts if g.geom_type == "Polygon" and g.area >= 2),
        key=lambda g: -g.area,
    )


def train(excluded):
    data = Path(__file__).resolve().parents[1] / "data"
    catalog = json.loads((data / "catalog.json").read_text())["characters"]
    samples = defaultdict(list)
    for k, (file, _, kind) in sorted(templates(data, excluded).items()):
        if kind != "human":
            continue
        glyph = json.loads(file.read_text())
        for i, (s, entry) in enumerate(zip(glyph["strokes"], catalog[k]["sequence"])):
            pieces = main_parts(shape(parse(s)))
            if len(pieces) == 1:
                samples[entry[0]].append((k, i + 1, *encode(pieces[0])))
    return samples


def model(samples):
    banks = {}
    for name, group in samples.items():
        chars, slots, images, aspect = zip(*group)
        images = np.array(images, dtype=np.float32) / 255
        banks[name] = (chars, slots, images, np.array(aspect), images.sum(1))
    return banks


def inspect_one(name, p, banks, target=None):
    parts = main_parts(p)
    if not parts:
        return dict(name=name, parts=0)
    g = parts[0]
    row = dict(name=name, parts=len(parts), spurs=list(detours(g)))
    if name in banks:
        chars, slots, images, aspects, area = banks[name]
        img, aspect = encode(g)
        img = img.astype(np.float32) / 255
        diff = np.abs(images - img).sum(1) / (area + img.sum() + 1e-6) + 0.1 * np.abs(
            aspects - aspect
        )
        count = len(chars)
        if target in chars:
            count -= chars.count(target)
            if not count:
                return row
            diff[np.array(chars) == target] = np.inf
        i = int(diff.argmin())
        row.update(
            distance=round(float(diff[i]), 4),
            donor=chars[i],
            slot=slots[i],
            samples=count,
        )
    return row


def save_bank(path, excluded):
    # Pickle-free arrays. The held-out set is shared by all workers and retries.
    samples = train(set(excluded))
    rows = [(name, *item) for name, items in samples.items() for item in items]
    np.savez(
        path,
        labels=np.array([r[:3] for r in rows]),
        images=np.array([r[3] for r in rows]),
        aspects=np.array([r[4] for r in rows]),
        excluded=excluded,
    )


def load_bank():
    import os

    path = os.environ.get("SHAPE_BANK")
    if not path:
        return {}
    samples = defaultdict(list)
    with np.load(path, allow_pickle=False) as bank:
        if bank["excluded"].item() != os.environ["TARGETS"]:
            raise ValueError("stroke bank belongs to a different holdout")
        for (name, k, slot), im, aspect in zip(
            bank["labels"], bank["images"], bank["aspects"]
        ):
            samples[str(name)].append((str(k), int(slot), im, aspect))
    return model(samples)


def inspect_shapes(names, polys, banks, target=None):
    rows = []
    for i, (name, p) in enumerate(zip(names, polys, strict=True)):
        row = inspect_one(name, p, banks, target)
        row["stroke"] = i + 1
        parts = main_parts(p)
        row["detached"] = not parts or (
            len(parts) > 1 and parts[1].area > max(150, 0.04 * p.area)
        )
        # Rare variants remain observable but cannot by themselves veto a stroke.
        row["supported"] = row.get("samples", 0) >= 20
        rows.append(row)
    for i, r in enumerate(rows):
        d = r.get("distance", 0)
        adjacent = any(
            rows[j]["supported"] and rows[j]["distance"] > 0.26
            for j in (i - 1, i + 1)
            if 0 <= j < len(rows)
        )
        r["suspect"] = r["detached"] or (
            r["supported"]
            and (
                (d > 0.50 and r["samples"] >= 32)
                or (d > 0.40 and adjacent)
                or (d > 0.33 and any(s["depth"] > 100 for s in r["spurs"]))
            )
        )
    return rows


def apply_shape_verdict(qa, rows):
    qa["shape_checks"] = rows
    v = qa["verdict"]
    for row in rows:
        if not row["suspect"]:
            continue
        i = row["stroke"]
        detail = (
            "存在分离的笔画区域"
            if row["detached"]
            else row["reason"]
            if row.get("distance") is None and row.get("reason")
            else f"五维归纳轮廓（{row['samples']} 笔）{row['reason']}"
            if row.get("model") in ("atlas-v7", "atlas-v8", "atlas-v9", "atlas-v10", "atlas-v11", "atlas-v12", "atlas-v13", "atlas-v14", "atlas-v15")
            else f"最接近的同名笔画「{row['donor']}」第 {row['slot']} 笔，轮廓距离 {row['distance']:.3f}"
        )
        v["stroke_checks"].append(
            dict(stroke=i, rule=row["name"] + "笔型异常", detail=detail)
        )
        v["suspect_strokes"] = sorted(set(v["suspect_strokes"] + [i]))
        if "stroke_shape" not in v["reasons"]:
            v["reasons"].append("stroke_shape")
            v["soft"].append("stroke_shape")
        v["requires_review"] = True
        v["verdict"] = "needs_review"


if __name__ == "__main__":
    import sys

    save_bank(sys.argv[1], sys.argv[2])
