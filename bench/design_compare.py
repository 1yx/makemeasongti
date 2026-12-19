"""Independent checks for contact, serif transfer and component ranking."""

import json
import sys
from collections import Counter, defaultdict
from itertools import combinations, groupby

import cv2
import numpy as np
from shapely.geometry import LineString, Point
from shapely.ops import unary_union

from bench.design_rules import CASES, OUT, D, add, poly, production, read, save
from bench.rejected_report import rejected_paths

sys.path.insert(0, "engine")
from shape_guard import detours


def through(p, q):
    r = p.difference(q)
    return sum(u.area > 350 for u in getattr(r, "geoms", [r])) >= 2


def inspect(k, src, ps, names, ms=None):
    for i, p in enumerate(ps):
        for item in detours(p):
            pos = "未知"
            if ms is not None and len(ms[i]) >= 2:
                line = LineString(ms[i])
                t = line.project(Point(np.mean(item["seam"], axis=0)), normalized=True)
                pos = "中段" if 0.15 < t < 0.85 else "端"
            add("spurs", src, k, i + 1, names[i], pos, item["depth"])
    for (i, p), (j, q) in combinations(enumerate(ps), 2):
        if not p.intersects(q):
            continue
        cell = p.intersection(q)
        typ = "相接"
        if cell.area > 1:
            typ = "贯穿" if through(p, q) and through(q, p) else "可疑重叠"
        if ms is not None and len(ms[i]) >= 2 and len(ms[j]) >= 2:
            a, b = LineString(ms[i]), LineString(ms[j])
            c = a.intersection(b)
            if (
                c.geom_type == "Point"
                and not c.is_empty
                and all(0.18 < t.project(c, normalized=True) < 0.82 for t in (a, b))
            ):
                add(
                    "cross",
                    k,
                    i + 1,
                    j + 1,
                    typ,
                    round(cell.area, 2),
                    int(cell.covers(c)),
                )
        if typ != "相接" or src != "生产":
            add("joint", src, k, i + 1, j + 1, typ, round(cell.area, 3))
    ink = poly(read(D / "font-inputs" / f"{ord(k):x}.json")["path"])
    u = unary_union(ps)
    add(
        "ink",
        src,
        k,
        round(ink.difference(u).area / ink.area * 100, 6),
        round(u.difference(ink).area / ink.area * 100, 6),
    )


def mask(p, size=48, scale=1024, origin=(0, -128)):
    result = np.zeros((size, size), np.uint8)
    for a in getattr(p, "geoms", [p]):
        if not a.is_empty:
            cv2.fillPoly(
                result,
                [
                    np.rint((np.asarray(r.coords) - origin) * size * 8 / scale).astype(
                        np.int32
                    )
                    for r in [a.exterior, *a.interiors]
                ],
                1,
                shift=3,
            )
    return result


def transfer(samples):
    counts = Counter(s[1] for s in samples)
    training = [s for s in samples if counts[s[1]] >= 5]
    masks = np.array([s[2] for s in training], np.float32).reshape(len(training), -1)
    for key, label, img in samples:
        if counts[label] >= 5:
            continue
        dist = ((masks - img.flatten()) ** 2).sum(1)
        for mode in ["同名", "跨名"]:
            ids = [
                i
                for i, (other, l, _) in enumerate(training)
                if other[0] != key[0] and (l[0] == label[0]) == (mode == "同名")
            ]
            if ids:
                j = min(ids, key=dist.__getitem__)
                add(
                    "transfer",
                    key,
                    *label,
                    counts[label],
                    mode,
                    training[j][0],
                    training[j][1][2],
                )


def rank(groups):
    for (component, seq), rows in groups.items():
        if len(rows) < 3:
            continue
        union = np.array([x[2].max(0) for x in rows], np.float32)
        # Ink centroid and marginal whitespace distribution on the glyph grid.
        hist = np.hstack((union.mean(1), union.mean(2)))
        centers = np.array([np.argwhere(a).mean(0) / len(a) for a in union])
        for i, (k, start, parts) in enumerate(rows):
            iou = np.minimum(union, union[i]).sum((1, 2)) / np.maximum(
                union, union[i]
            ).sum((1, 2))
            iou[i] = -1
            a = iou.argmax()
            near = np.where((iou >= iou[a] - 0.03) & (iou >= 0.55))[0]
            if len(near) < 2:
                continue
            penalty = np.abs(hist - hist[i]).mean(1) + np.linalg.norm(
                centers - centers[i], axis=1
            )
            b = near[(iou[near] - penalty[near]).argmax()]

            def score(j, rows=rows, parts=parts):
                alt = rows[j][2]
                return (
                    np.minimum(alt, parts).sum((1, 2))
                    / np.maximum(alt, parts).sum((1, 2))
                ).mean()

            add(
                "rank",
                k,
                start,
                component,
                len(near),
                rows[a][0],
                rows[b][0],
                round(score(a), 6),
                round(score(b), 6),
            )


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name, header in [
        ("ink", "来源 字 缺失百分比 越界百分比"),
        ("joint", "来源 字 一 二 类型 面积"),
        ("spurs", "来源 字 笔 笔名 位置 深度"),
        ("cross", "字 一 二 类型 面积 包含交点"),
        ("transfer", "笔 笔名 形态 头衬 尾衬 头盖 尾盖 样本 模式 来源 预测"),
        ("rank", "字 首笔 部件 近邻 原 新 原分 新分"),
    ]:
        add(name, *header.split())
    atlas = json.loads(
        (D / "candidates/stroke_atlas/atlas.js").read_text().split("=", 1)[1][:-1]
    )
    pending = read(D / "dimension-reviews/dim3.json")["rejected"]
    records = read(D / "rejected/index.json")
    cat = read(D / "catalog.json")["characters"]
    for k in read(Path("bench/rejected_cases.json")):
        paths = rejected_paths(k, records.get(k), atlas, pending)
        inspect(k, "驳回", list(map(poly, paths)), [s[0] for s in cat[k]["sequence"]])
    for k in "臂柑十赌绪蕉腺漆丢":
        case = read(CASES / f"{k}.json")
        for mode in ("order", "component"):
            inspect(
                k,
                mode,
                list(map(poly, case[mode]["paths"])),
                [c["name"] for c in case[mode]["checks"]],
            )
    save()
    samples, groups = [], defaultdict(list)
    for z, (k, src, ps, ms, labels, seq) in enumerate(production()):
        inspect(k, "生产", ps, [s[0] for s in seq], ms)
        for i, (p, m, label) in enumerate(zip(ps, ms, labels)):
            if label[0].startswith("竖") and len(m) >= 2:
                samples.append(
                    (k + str(i + 1), label, mask(p, 24, 160, m[0] - [80, 108]))
                )
        for component, ids in groupby(range(len(seq)), key=lambda i: seq[i][1]):
            ids = list(ids)
            if len(ids) < 2 or len(ids) == len(seq):
                continue
            parts = np.array([mask(ps[i]) for i in ids])
            if parts.sum((1, 2)).min():
                groups[component, tuple(seq[i][0] for i in ids)].append(
                    (k, ids[0] + 1, parts)
                )
        if z % 500 == 0:
            print(z, flush=True)
            save()
    transfer(samples)
    rank(groups)
    save()


if __name__ == "__main__":
    from pathlib import Path

    main()
