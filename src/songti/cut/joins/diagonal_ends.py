"""Separate falling strokes from adjacent vertical strokes, preserving crossings."""

from shapely.geometry import Polygon, box

from songti.cut.features.width_transition import band, sides
from songti.cut.joins.covered_spurs import inset_seam
from songti.cut.joins.outline_ops import cut, good
from songti.cut.retrieval.operand_edges import water_contact


def inspect_diagonal_ends(names, ps, group, change):
    for i in range(len(names)):
        if names[i] == "捺" and good(ps[i]):
            _trim_duplicate_stem(names, ps, i, change)
        elif group(i, ["平撇", "竖提"]):
            _split_flat_entry(ps, i, change)
        elif group(i, ["撇", "竖", "横折"]):
            _restore_frame_tip(ps, i, change)

    for i in range(len(names) - 2):
        if group(i, ["撇", "竖", "横折"]):
            pair = inset_seam(ps[i], ps[i + 1])
            if pair:
                change("覆盖接缝毛刺归还撇", [i, i + 1], pair, min_delta=0.001)
    for i in range(len(names)):
        if group(i, ["提", "横撇", "捺"]):
            for fixed in water_contact(ps[i], ps[i + 2]):
                if change("提捺短接缝", [i, i + 2], fixed, max_growth=3):
                    break


def _trim_duplicate_stem(names, ps, i, change):
    # A 捺 may duplicate an entire vertical strip at its beginning.
    foot = ps[i]
    for j in range(max(0, i - 3), i):
        if names[j] != "竖" or not good(ps[j]):
            continue
        v = ps[j]
        vb = band(v, 1)
        if not vb:
            continue
        x, X = vb
        if (
            abs(foot.bounds[0] - x) > 1
            or foot.bounds[2] < X + 140
            or foot.bounds[3] > v.bounds[3] - 60
        ):
            continue
        if foot.intersection(v).area < 0.12 * foot.area:
            continue
        clean = foot.intersection(box(X, -200, 1200, 1100)).buffer(0)
        if (
            good(clean)
            and clean.bounds[3] < foot.bounds[3] - 40
            and clean.bounds[1] == foot.bounds[1]
        ):
            change("捺笔头重复覆盖竖身", [i, j], [clean, v])


def _split_flat_entry(ps, i, change):
    # A 平撇 continuing left across the top of a 竖提. Join the two
    # actual corners of the upright instead of cutting midway along it.
    p, v = ps[i : i + 2]
    vb = band(v, 1)
    if not vb or p.distance(v) > 0.001:
        return
    x, X = vb
    if p.bounds[0] - X < 100:
        return
    tops = [max(a[1], b[1]) for a, b in sides(v) if a[0] == b[0] == X and abs(a[1] - b[1]) > 90]
    if not tops:
        return
    y = max(tops)
    for a, b in sides(v):
        left_side, r = sorted([a, b])
        if (
            left_side[0] != x
            or not 8 < r[0] - X < 65
            or not 5 < r[1] - y < 64
            or not 8 < left_side[1] - r[1] < 60
        ):
            continue
        pair = cut(v.union(p), (X, y), r)
        if len(pair) == 2:
            change(
                "平撇末段误归竖提",
                [i, i + 1],
                sorted(pair, key=lambda g: -g.centroid.y),
            )
            break


def _restore_frame_tip(ps, i, change):
    # When the left side of a frame passes through a diagonal, the cap
    # is above the diagonal. A single shared edge would truncate it.
    p, v, q = ps[i : i + 3]
    vb = band(v, 1)
    if not vb or p.distance(v) > 0.01:
        return
    x, X = vb
    if q.bounds[3] < v.bounds[3] + 40 or v.bounds[1] > q.bounds[1] + 40:
        return
    for a, b in sides(p):
        low, high = sorted([a, b], key=lambda u: u[1])
        if low[0] != x or high[0] != x or not 38 < high[1] - low[1] < 125:
            continue
        if not 30 < high[1] - v.bounds[3] < 130:
            continue
        tips = [
            u for u, w in sides(p) if w == high and 35 < u[0] - x < 100 and 10 < high[1] - u[1] < 45
        ]
        tips += [
            w for u, w in sides(p) if u == high and 35 < w[0] - x < 100 and 10 < high[1] - w[1] < 45
        ]
        stem = [max(u[1], w[1]) for u, w in sides(v) if u[0] == w[0] == X and abs(w[1] - u[1]) > 90]
        if not tips or not stem:
            continue
        tip = tips[0]
        if not 30 < tip[1] - low[1] < 105:
            continue
        cap = Polygon([low, high, tip])
        cover = Polygon(
            [
                (x, v.bounds[1] + 50),
                (x, high[1]),
                tip,
                (X, max(stem)),
                (X, v.bounds[1] + 50),
            ]
        )
        if change(
            "穿撇的竖笔缺少上端",
            [i, i + 1],
            [p.difference(cap), v.union(cover)],
        ):
            break
