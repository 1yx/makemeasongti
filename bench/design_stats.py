"""Summarize design_rules and design_compare CSV measurements."""

import csv
import json
from collections import Counter, defaultdict

import numpy as np
from shapely.geometry import LineString

from bench.design_rules import OUT, D, edges, poly, read


def rows(name):
    with (OUT / (name + ".csv")).open(encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def check_seat():
    atlas = json.loads(
        (D / "candidates/stroke_atlas/atlas.js").read_text().split("=", 1)[1][:-1]
    )
    records = rows("seat")
    for r in records:
        r["直身"] = "未测"
        if r["贴合"] != "完整":
            continue
        i = int(r["笔"]) - 1
        p = poly(atlas["paths"][atlas["glyphs"][r["字"]]["paths"][i]])
        side = int(r["方向"] in "上下")
        sign = 1 if r["方向"] in "上右" else -1
        x = p.bounds[side + 2 * int(sign > 0)]
        for a, b in edges(p):
            if (
                max(abs(a[side] - x), abs(b[side] - x)) > 0.1
                or abs(np.linalg.norm(a - b) - float(r["切面长"])) > 0.02
            ):
                continue
            lo, hi = sorted([a[1 - side], b[1 - side]])
            ok = True
            for depth in (8, 20, 40, 60):
                chord = LineString(
                    [np.roll([x - sign * depth, y], side) for y in (-500, 1500)]
                )
                section = chord.intersection(p)
                tol = 0.08 * (hi - lo)
                if not any(
                    abs(s.bounds[1 - side] - lo) <= tol
                    and abs(s.bounds[3 - side] - hi) <= tol
                    for s in getattr(section, "geoms", [section])
                    if not s.is_empty
                ):
                    ok = False
            r["直身"] = "是" if ok else "否"
            break
    with (OUT / "seats_checked.csv").open("w", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=records[0].keys())
        w.writeheader()
        w.writerows(records)


def stats():
    seats = rows("seats_checked")
    print("seat", Counter((r["方向"], r["直身"], r["衬线"]) for r in seats))
    print(
        "exceptions",
        [(r["字"], r["笔"]) for r in seats if r["直身"] == "是" and r["衬线"] != "无"],
    )
    sides = defaultdict(set)
    for r in seats:
        if r["笔名"] == "横":
            sides[r["字"] + r["笔"]].add(r["方向"] if r["贴合"] == "完整" else "局部")
    print("bar", Counter("".join(sorted(v)) for v in sides.values()))
    widths = rows("width")
    for n in [*"横竖撇捺点提", "常规提", "点水提", "齐提"]:
        sample = [
            r for r in widths if n in (r["笔名"], r["形态"]) and r["缺口"] and r["外凸"]
        ]
        train = [float(r["原"]) for r in sample if ord(r["字"]) % 2 == 0]
        cutoff = np.quantile(train, 0.95)
        test = [r for r in sample if ord(r["字"]) % 2]
        print(
            n,
            len(sample),
            len(test),
            round(cutoff, 3),
            [sum(float(r[t]) > cutoff for r in test) for t in ["原", "缺口", "外凸"]],
        )
    groups = defaultdict(lambda: defaultdict(list))
    for r in widths:
        if r["形态"] in ("齐横", "垂竖"):
            groups[r["字"]][r["笔名"]].append(float(r["宽"]))
    xy = [
        [np.median(g[n]) for n in "横竖"]
        for g in groups.values()
        if "横" in g and "竖" in g
    ]
    x, y = np.array(xy).T
    print(
        "全",
        len(x),
        np.median(x),
        np.median(y),
        np.corrcoef(x, y)[0, 1],
        np.percentile(y / x, [10, 50, 90]),
    )
    catalog = read(D / "catalog.json")["characters"]
    parts = defaultdict(list)
    for r in widths:
        if r["形态"] in ("齐横", "垂竖"):
            comp = catalog[r["字"]]["sequence"][int(r["笔"]) - 1][1]
            parts[r["字"], comp].append(r)
    places = defaultdict(list)
    for rs in parts.values():
        pos = np.mean([float(r["x"]) for r in rs])
        xy = [[float(r["宽"]) for r in rs if r["笔名"] == n] for n in "横竖"]
        if all(xy):
            places["左" if pos < 380 else "右" if pos > 644 else "中"].append(
                list(map(np.median, xy))
            )
    for place, v in places.items():
        x, y = np.array(v).T
        print(
            place,
            len(x),
            np.median(x),
            np.median(y),
            np.corrcoef(x, y)[0, 1],
            np.percentile(y / x, [10, 50, 90]),
        )
    folds = rows("fold")
    for n in ("横折", "竖折", "横折钩"):
        rs = [r for r in folds if r["笔名"] == n]
        err = []
        for r in rs:
            g = groups[r["字"]]
            if g.get("横") and g.get("竖"):
                err.append(
                    [
                        abs(float(r[t]) / np.median(g[u]) - 1)
                        for t, u in zip("前后", "竖横" if n == "竖折" else "横竖")
                    ]
                )
        print(
            n,
            len(rs),
            len(err),
            np.median(err, 0),
            np.mean(np.max(err, 1) < 0.2),
            np.percentile([float(r["角度"]) for r in rs], [10, 50, 90]),
            sum(float(r["折外伸"]) > 0.15 for r in rs),
        )
    for n in ("joint", "spurs", "ink", "cross"):
        rs = rows(n)
        if n == "ink":
            print(
                n,
                Counter(
                    (r["来源"], float(r["缺失百分比"]) + float(r["越界百分比"]) > 0.01)
                    for r in rs
                ),
            )
        elif n == "spurs":
            print(
                n,
                Counter(
                    (s, pos)
                    for s, k, i, pos in {
                        (r["来源"], r["字"], r["笔"], r["位置"]) for r in rs
                    }
                ),
            )
        else:
            print(
                n,
                Counter(
                    (r.get("来源", ""), r["类型"], r.get("包含交点", "")) for r in rs
                ),
            )
    for mode in ("同名", "跨名"):
        t = [r for r in rows("transfer") if r["模式"] == mode]
        print(mode, len(t), Counter((r["头衬"], r["预测"]) for r in t))
    rank = rows("rank")
    delta = np.array([float(r["新分"]) - float(r["原分"]) for r in rank])
    if rank:
        print(
            "rank",
            len(rank),
            sum(r["原"] != r["新"] for r in rank),
            sum(delta > 0),
            sum(delta < 0),
            delta.mean(),
            np.mean([float(r["原分"]) for r in rank]),
        )


if __name__ == "__main__":
    import sys

    if "--measure" in sys.argv:
        check_seat()
    stats()
