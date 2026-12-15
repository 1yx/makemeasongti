"""Use native horizontal and vertical edges to separate overlapping bars."""

from collections import defaultdict

from shapely.geometry import box
from shapely.ops import unary_union


def horizontal_levels(p):
    lengths = defaultdict(float)
    coords = list(p.exterior.coords)
    for (x, y), (X, Y) in zip(coords, coords[1:]):
        if y == Y:
            lengths[y] += abs(X - x)
    return sorted(y for y, length in lengths.items() if length > 70)


def inspect_bars(names, ps, change, good, band, cut):
    for i, name in enumerate(names):
        if name == "横" and good(ps[i]):
            g = ps[i]
            pair = band(g, 0)
            if not pair:
                continue
            lo, hi = pair
            # A triangular overlap below a bar cannot belong to it if
            # both adjacent strokes cover it completely.
            if names[i + 1 : i + 3] == ["竖钩", "撇"] and 24 < lo - g.bounds[1] < 110:
                v, p = ps[i + 1 : i + 3]
                if good(v) and good(p) and v.bounds[3] > hi and p.bounds[3] <= hi + 1:
                    clean = g.intersection(box(-200, lo, 1200, 1100))
                    change(
                        "横下三角区重复覆盖竖钩和撇", [i, i + 1, i + 2], [clean, v, p]
                    )
        if names[i : i + 4] == ["竖", "横", "横", "竖"]:
            v, b, g, w = ps[i : i + 4]
            if (
                b.geom_type != "MultiPolygon"
                or len(b.geoms) != 2
                or not all(map(good, [g, v, w]))
            ):
                continue
            pair = band(g, 0)
            if not pair or band(v, 1) != band(w, 1) or not band(v, 1):
                continue
            lo, hi = pair
            right, upper = sorted(b.geoms, key=lambda p: p.bounds[1])
            if (
                upper.bounds[1] < hi + 30
                or g.bounds[2] > right.bounds[0] + 60
                or not right.intersects(g)
            ):
                continue
            allink = unary_union([v, right, g, w])
            bar = g.union(right).intersection(box(-200, lo, 1200, 1100))
            upperstem = v.intersection(box(-200, hi, 1200, 1100))
            lowerstem = allink.intersection(box(-200, -200, 1200, lo))
            change(
                "相邻横画错接竖身",
                [i, i + 1, i + 2, i + 3],
                [upperstem, upper, bar, lowerstem],
                min_ratio=0.4,
            )
        if names[i : i + 3] == ["横折", "横折钩", "竖"]:
            a, b, v = ps[i : i + 3]
            if a.geom_type != "Polygon" or not all(map(good, [b, v])) or not band(v, 1):
                continue
            levels = horizontal_levels(a)
            if len(levels) != 4:
                continue
            lo, hi, y, Y = levels
            x, X = band(v, 1)
            if not (
                20 < hi - lo < 45
                and 20 < Y - y < 45
                and y - hi > 80
                and a.bounds[1] >= lo - 0.01
                and v.bounds[3] > Y
                and b.bounds[1] < lo - 80
                and b.bounds[0] > X
            ):
                continue
            stem = box(x, hi, X, y)
            if stem.difference(a).area > 0.01:
                continue
            first = (
                a.intersection(box(-200, hi, 1200, 1100))
                .difference(stem)
                .union(box(x, y, X, Y))
            )
            second = b.union(a.intersection(box(-200, lo, 1200, hi)))
            change(
                "横折钩横段误归上方横折",
                [i, i + 1, i + 2],
                [first, second, v],
                min_ratio=0.45,
            )
        # A falling stroke on the next unit was assigned the preceding
        # bar's finial. Use the two native flats on its own joined region.
        if names[i : i + 2] == ["撇", "横"] and i and names[i - 1] in ("竖", "竖钩"):
            p, g = ps[i : i + 2]
            if not good(p) or not good(g) or not band(g, 0):
                continue
            if p.bounds[2] > g.bounds[0] + 130 or p.bounds[3] - p.bounds[1] > 120:
                continue
            lo, hi = band(g, 0)
            if not (g.bounds[3] > hi + 120 and g.bounds[1] < lo - 100):
                continue
            prior = next(
                (
                    j
                    for j in range(i - 2, max(-1, i - 5), -1)
                    if names[j] == "横"
                    and ps[j].geom_type == "Polygon"
                    and ps[j].intersection(p).area > p.area * 0.6
                ),
                None,
            )
            if prior is None:
                continue
            coords = list(g.exterior.coords)

            def start(y):
                return min(
                    (
                        min(a[0], b[0])
                        for a, b in zip(coords, coords[1:])
                        if a[1] == b[1] == y and abs(a[0] - b[0]) > 40
                    ),
                    default=None,
                )

            a, b = start(lo), start(hi)
            if a is None or b is None or not 0 < b - a < 40:
                continue
            parts = cut(g, (a, lo), (b, hi))
            if len(parts) != 2:
                continue
            pie, bar = sorted(parts, key=lambda q: q.bounds[0])
            if bar.bounds[1] < lo - 1 or bar.bounds[3] > hi + 100:
                continue
            change(
                "撇与相邻横画错位",
                [prior, i, i + 1],
                [ps[prior].union(p), pie, bar],
                max_growth=4,
                min_ratio=0.3,
            )


def inspect_joined_frames(names, ps, change, good, band):
    for i in range(len(ps) - 2):
        a, b, c = ps[i : i + 3]
        if (
            names[i : i + 3] == ["竖", "竖", "横折弯钩"]
            and a.geom_type == "MultiPolygon"
            and len(a.geoms) == 2
            and good(b)
            and good(c)
        ):
            bar, stem = sorted(a.geoms, key=lambda p: p.bounds[1])
            if (
                good(stem)
                and good(bar)
                and band(stem, 1)
                and band(bar, 0)
                and bar.bounds[3] < min(stem.bounds[1], b.bounds[1])
                and bar.bounds[2] - bar.bounds[0] > 3 * (bar.bounds[3] - bar.bounds[1])
                and bar.intersection(c).length > 35
                and bar.bounds[1] > c.bounds[3] - 35
            ):
                change(
                    "折弯钩起横错归相邻竖",
                    [i, i + 2],
                    [stem, bar.union(c)],
                    min_ratio=0.4,
                )
        # Two aligned counters reveal a frame and its crossing middle stem.
        if (
            names[i : i + 4] != ["竖", "横折", "横", "撇"]
            or b.geom_type != "Polygon"
            or len(b.interiors) != 2
        ):
            continue
        p = ps[i + 3]
        if (
            not all(map(good, [a, c, p]))
            or a.difference(b).area > 0.01
            or c.difference(b).area > 0.01
        ):
            continue
        h, j = sorted([ring.bounds for ring in b.interiors])
        l, y, x, t = h
        X, Y, r, T = j
        pair = band(c, 0)
        if not (
            t == T
            and y == Y
            and 35 < X - x < 100
            and pair
            and pair[1] == y
            and abs(c.bounds[2] - r) < 1
        ):
            continue
        bar = box(l, pair[0], r, y)
        stem = box(x, y, X, t)
        if stem.difference(b).area > 0.01 or bar.difference(b).area > 0.01:
            continue
        turn = b.difference(unary_union([a, bar, stem]))
        change(
            "横折重复覆盖框内笔画",
            [i, i + 1, i + 2, i + 3],
            [a, turn, bar, p.union(stem)],
            min_ratio=0.34,
        )
