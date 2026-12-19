"""Controls with independent median selection, visible corners and human negatives."""

from itertools import combinations

import numpy as np
from shapely.geometry import LineString, Point

from bench.design_compare import detours, through
from bench.design_rules import CASES, OUT, add, poly, production, read, save


def topology(k, ps, ms):
    lines = [LineString(m) if len(m) > 1 else None for m in ms]
    for (i, a), (j, b) in combinations(enumerate(lines), 2):
        if not a or not b:
            continue
        p, q = ps[i], ps[j]
        hit = a.intersection(b)
        if (
            hit.geom_type == "Point"
            and not hit.is_empty
            and all(0.18 < line.project(hit, normalized=True) < 0.82 for line in (a, b))
        ):
            c = p.intersection(q)
            add(
                "midpoint",
                k,
                i + 1,
                j + 1,
                int(c.covers(hit)),
                int(through(p, q) and through(q, p)),
                round(c.area, 3),
            )
        for u, v, m, n in ((i, j, a, b), (j, i, b, a)):
            for idx in (0, -1):
                point = Point(m.coords[idx])
                if (
                    not 0.2 < n.project(point, normalized=True) < 0.8
                    or ps[v].boundary.distance(point) > 2
                ):
                    continue
                if ps[u].boundary.distance(point) > 2 or ps[u].distance(ps[v]) > 0.1:
                    continue
                shared = ps[u].boundary.intersection(ps[v].boundary).length
                if shared >= 16:
                    add(
                        "abut",
                        k,
                        u + 1,
                        v + 1,
                        idx,
                        round(p.intersection(q).area, 3),
                        round(shared, 2),
                        round(p.intersection(q).intersection(point.buffer(70)).area, 3),
                    )


def corner(k, i, p, m, n):
    if n not in ("横折", "竖折", "横折钩") or len(m) < 4:
        return
    h = n != "竖折"
    c = np.argmax((m[:, 0] if h else -m[:, 0]) + (m[:, 1] if h else -m[:, 1]))
    if not 0 < c < len(m) - 1:
        return
    a, b = LineString(m[: c + 1]), LineString(m[c:])
    if min(a.length, b.length) < 30:
        return

    def direction(line):
        return np.subtract(
            line.interpolate(0.55, normalized=True).coords[0],
            line.interpolate(0.2, normalized=True).coords[0],
        )

    x, y = direction(a), direction(b)
    angle = np.degrees(np.arctan2(abs(x[0] * y[1] - x[1] * y[0]), x @ y))
    add("bend", k, i + 1, n, round(angle, 2))


def main():
    OUT.mkdir(exist_ok=True, parents=True)
    add("abut", "字", "端笔", "身笔", "端点", "重叠", "共边", "附近重叠")
    add("midpoint", "字", "笔一", "笔二", "包含", "贯穿", "面积")
    add("bend", "字", "笔", "笔名", "局部转角")
    for k, src, ps, ms, labels, seq in production():
        topology(k, ps, ms)
        for i, (p, m, l) in enumerate(zip(ps, ms, labels)):
            corner(k, i, p, m, l[0])
    save()
    for folder in ("before_priority", "before_rail", "cases"):
        paths = read(CASES.parent / folder / "蕉.json")["order"]["paths"]
        print(
            folder,
            [
                (i + 1, round(d["depth"], 1))
                for i, s in enumerate(paths)
                for d in detours(poly(s))
            ],
        )
    for k, i, j in [("漆", 6, 4), ("丢", 5, 4), ("腺", 10, 9)]:
        paths = read(CASES / f"{k}.json")["order"]["paths"]
        p, q = poly(paths[i - 1]), poly(paths[j - 1])
        print(k, i, p.boundary.intersection(q.boundary).length, p.intersection(q).area)
    print("done")


if __name__ == "__main__":
    main()
