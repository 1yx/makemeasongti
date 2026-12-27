"""Local repartition of target ink. Geometry gates are independent of character IDs."""

import numpy as np
import shapely as sh
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import polygonize, unary_union

from songti.cut.joins.rails import lineBand
from songti.cut.joins.topology import shoulder_anchor
from songti.cut.joins.wood_seam import stem_seam


def adjust(names, polys, guides, loops):
    """Update the proposed polygons in place and return a record of changed slots.

    Native edges constrain shoulders and seams. The order matters. In particular,
    only bars recovered in this call are eligible for the notch pass.
    """
    log = []
    nodes = np.unique(np.vstack([n for *_, n in loops]), axis=0)
    lines = [(a, b) for _, _, edges, _ in loops for a, b in edges]

    def commit(kind, ids, new, **info):
        old = [polys[i] for i in ids]
        if not all(acceptable(g) for g in new):
            new = [g.buffer(0) for g in new]
            if not all(acceptable(g) for g in new):
                return False
        if any(
            a.symmetric_difference(b).area > (1.25 if kind == "parallel-recover" else 0.42) * a.area
            for a, b in zip(old, new)
        ):
            return False
        if unary_union(old).symmetric_difference(unary_union(new)).area > 0.001:
            return False
        for i, g in zip(ids, new):
            polys[i] = g
        log.append(dict(kind=kind, strokes=[i + 1 for i in ids], **info))
        return True

    _recover_shoulders(names, polys, lines, commit)
    _remove_false_corners(names, polys, nodes, commit)
    _restore_crossings(names, polys, nodes, commit)
    _separate_bars(names, polys, guides, nodes, commit)
    _fill_notches(names, polys, nodes, log, commit)
    _join_stem_heads(names, polys, lines, commit)

    return log


def acceptable(p):
    return p.geom_type == "Polygon" and not p.is_empty and p.is_valid


def divide(whole, a, b):
    net = unary_union([whole.boundary, LineString([a, b])])
    return [
        g for g in polygonize(net) if whole.contains(g.representative_point()) and g.area > 1e-5
    ]


def angle(u, v):
    return np.degrees(
        np.arccos(np.clip(u @ v / max(1e-8, np.linalg.norm(u) * np.linalg.norm(v)), -1, 1))
    )


def _recover_shoulders(names, polys, lines, commit):
    # Shoulder. A downward left edge meets the smooth right-hand curve of 撇.
    # Search actual curve endpoints, requiring a two-face split and two tangent tests.
    for i, name in enumerate(names):
        if name != "撇" or not acceptable(polys[i]):
            continue
        for j in range(i + 1, len(names)):
            if not names[j].startswith("竖") or not acceptable(polys[j]):
                continue
            p, q = polys[i], polys[j]
            if p.distance(q) > 0.01:
                continue
            union = p.union(q)
            if not acceptable(union):
                continue
            # Prefer the actual frame corner even when the visible shoulder
            # is shorter than the generic tangent-search window.
            cap = shoulder_anchor(names, polys, j)
            solutions = []
            for end, low in lines:
                if low[0] != end[0] or low[1] - end[1] < 55 or q.boundary.distance(Point(end)) > 2:
                    continue
                if p.boundary.distance(Point(low)) > 2 or abs(q.bounds[3] - low[1]) > 190:
                    continue
                # An interior join between two smooth curves cannot terminate a shoulder.
                for top, _ in lines:
                    dx, dy = top - low
                    if cap is not None:
                        if np.linalg.norm(top - cap) > 0.1 or dx <= 0 or dy <= 0:
                            continue
                    elif not (18 < dx < 120 and 25 < dy < 180):
                        continue
                    if p.boundary.distance(Point(top)) > 5:
                        continue
                    if union.boundary.distance(Point(top)) > 0.001:
                        continue
                    parts = divide(union, low, top)
                    if len(parts) != 2:
                        continue
                    pie, shu = sorted(parts, key=lambda g: -p.intersection(g).area)
                    # A covered frame head can lose ink, never acquire a
                    # sliver of the falling stroke beyond its existing cap.
                    if cap is not None and shu.difference(q).area > 0.001:
                        continue
                    pts = np.array(pie.exterior.coords[:-1])
                    a, b = [np.linalg.norm(pts - x, axis=1).argmin() for x in (low, top)]
                    if (b + 1) % len(pts) == a:
                        a, b = b, a
                    if (a + 1) % len(pts) != b:
                        continue
                    v = pts[b] - pts[a]
                    worst = max(
                        angle(pts[a] - pts[a - 1], v),
                        angle(v, pts[(b + 1) % len(pts)] - pts[b]),
                    )
                    if worst < 12:
                        solutions.append((worst, pie, shu, [low.tolist(), top.tolist()]))
            if solutions:
                deg, pie, shu, seam = min(solutions, key=lambda s: s[0])
                commit("shoulder", [i, j], [pie, shu], seam=seam, turn=round(float(deg), 2))


def _remove_false_corners(names, polys, nodes, commit):
    # A kink with a synthetic apex between two original vertices is a
    # candidate for re-cutting. Only two touching strokes may exchange ink.
    for i, p in enumerate(polys):
        if names[i] != "竖" or not acceptable(p):
            continue
        for j, q in enumerate(polys):
            if names[j] != "撇" or not acceptable(q) or p.distance(q) > 0.01:
                continue
            union = p.union(q)
            if not acceptable(union):
                continue
            anchors = [
                n
                for n in nodes
                if p.boundary.distance(Point(n)) < 0.01 and q.boundary.distance(Point(n)) < 0.01
            ]
            for a in anchors:
                for b in anchors:
                    if not 6 < b[0] - a[0] < 50 or abs(a[1] - b[1]) > 2:
                        continue
                    if a[1] - p.bounds[1] < 4:
                        continue
                    parts = divide(union, a, b)
                    if len(parts) != 2:
                        continue
                    v, f = sorted(parts, key=lambda g: -p.intersection(g).area)
                    if v.bounds[1] > p.bounds[1] + 3 and p.area - v.area < 1200:
                        commit("junction", [i, j], [v, f])


def _restore_crossings(names, polys, nodes, commit):
    # Shared cross: assign the two straight strips first, then give the
    # remaining diagonal lobes to their incident strokes.
    for h, name in enumerate(names):
        if name != "横" or not acceptable(polys[h]):
            continue
        band = lineBand(polys[h], 0)
        if not band:
            continue
        bottom, top = band
        if names[h + 1 : h + 4] == ["竖", "撇", "捺"] and all(
            acceptable(g) for g in polys[h + 1 : h + 4]
        ):
            bar, v, p, n = polys[h : h + 4]
            vb = lineBand(v, 1)
            if vb and v.bounds[1] < bottom - 60 and v.bounds[3] > top + 60:
                x, X = vb
                if (
                    abs(p.bounds[3] - bottom) < 22
                    and abs(n.bounds[3] - bottom) < 22
                    and abs(p.bounds[2] - x) < 30
                    and abs(n.bounds[0] - X) < 30
                ):
                    total = unary_union([bar, v, p, n])
                    window = sh.box(x - 85, bottom - 48, X + 85, top + 6)
                    region = total.intersection(window)
                    keep = [
                        sh.box(x - 86, bottom, X + 86, top),
                        sh.box(x, bottom - 50, X, top + 8),
                        sh.box(x - 86, bottom - 50, x, bottom),
                        sh.box(X, bottom - 50, X + 86, bottom),
                    ]
                    new = [
                        g.difference(window).union(region.intersection(rect))
                        for g, rect in zip([bar, v, p, n], keep)
                    ]
                    commit("junction", list(range(h, h + 4)), new)
        if names[h + 1 : h + 3] == ["撇", "捺"] and all(
            acceptable(g) for g in polys[h + 1 : h + 3]
        ):
            bar, p, n = polys[h : h + 3]
            if (
                p.bounds[3] > top + 15
                and bottom < n.bounds[3] < top + 4
                and n.bounds[1] < bottom - 60
            ):
                # The foot starts on the underside. Join the two native entry/exit pairs
                # of the through-stroke directly across the bar.
                def near(y, p=p):
                    return sorted(
                        [x for x, t in nodes if abs(t - y) < 0.01 and p.distance(Point(x, y)) < 4]
                    )

                lo, hi = near(bottom), near(top)
                if len(lo) >= 2 and len(hi) >= 2:
                    a, b = lo[:2]
                    c, d = hi[:2]
                    if (
                        25 < b - a < 120
                        and 25 < d - c < 120
                        and abs(c - a) < 35
                        and abs(d - b) < 35
                    ):
                        strip = sh.box(a - 40, bottom, d + 50, top)
                        newp = p.difference(strip).union(
                            Polygon([(a, bottom), (b, bottom), (d, top), (c, top)])
                        )
                        commit(
                            "junction",
                            [h, h + 1, h + 2],
                            [
                                bar,
                                newp,
                                n.intersection(sh.box(-100, -200, 1200, bottom)),
                            ],
                        )


def _separate_bars(names, polys, guides, nodes, commit):
    # Same-direction bars: find opposite notches between the two serif peaks.
    for i, p in enumerate(polys):
        if names[i] != "横" or not acceptable(p):
            continue
        band = lineBand(p, 0)
        if not band:
            continue
        base, top = band
        for j in range(i + 1, len(names)):
            q = polys[j]
            if names[j] != "横" or not acceptable(q) or abs(q.bounds[1] - base) > 6:
                continue
            # When a third stroke owns the missing beginning of the second bar,
            # recover that bar from the two native notches and the continuous strip.
            gap = q.bounds[0] - p.bounds[2]
            if 15 < gap < 230 and abs(guides[j][0, 1] - base) < 45:
                tips = [
                    n for n in nodes if abs(n[0] - p.bounds[2]) < 16 and p.distance(Point(n)) < 0.01
                ]
                tips = sorted(tips, key=lambda n: -n[0])
                if len(tips) < 2:
                    continue
                a, b = sorted(tips[:2], key=lambda n: -n[1])
                if abs(a[1] - top) > 8 or abs(b[1] - base) > 12:
                    continue
                for t, r in enumerate(polys):
                    if names[t] not in ("撇", "竖") or not acceptable(r):
                        continue
                    if (
                        r.distance(q) > 0.01
                        or r.distance(p) > 0.01
                        or not r.bounds[1] < base < top < r.bounds[3]
                    ):
                        continue
                    # The left edge already borders the previous stroke. Recover the
                    # upright's two sides by joining corresponding contour endpoints.
                    ends = [
                        [
                            x
                            for x, y in nodes
                            if abs(y - z) < 0.01
                            and x > b[0] + 20
                            and x < q.bounds[0] + 10
                            and r.distance(Point(x, y)) < 0.01
                        ]
                        for z in (base, top)
                    ]
                    if any(len(e) != 2 for e in ends):
                        continue
                    (u, v), (w, z) = map(sorted, ends)
                    if not (36 < v - u < 98 and 36 < z - w < 98):
                        continue
                    full = q.union(r)
                    newbar = full.intersection(
                        sh.box(a[0] - 12, base, q.bounds[0] + 85, top)
                    ).union(q)
                    side = sh.box(a[0] - 12, base, q.bounds[0] + 85, top)
                    stem = r.difference(side).union(
                        Polygon([(u, base), (v, base), (z, top), (w, top)])
                    )
                    if commit("parallel-recover", [j, t], [newbar, stem]):
                        break
            if q.bounds[2] - p.bounds[2] < 100 or p.distance(q) > 0.001:
                continue
            union = p.union(q)
            if not acceptable(union):
                continue
            x = (guides[i][-1, 0] + guides[j][0, 0]) / 2
            local = [
                a for a in nodes if abs(a[0] - x) < 75 and union.boundary.distance(Point(a)) < 0.001
            ]
            pairs = [
                (a, b)
                for a in local
                for b in local
                if abs(a[1] - top) < 7 and abs(b[1] - base) < 11 and abs(a[0] - b[0]) < 16
            ]
            for a, b in sorted(pairs, key=lambda ab: abs(ab[0][0] - x) + abs(ab[1][0] - x)):
                parts = divide(union, a, b)
                if len(parts) == 2 and commit(
                    "parallel", [i, j], sorted(parts, key=lambda g: g.centroid.x)
                ):
                    break


def _fill_notches(names, polys, nodes, log, commit):
    # A narrow triangular notch under a recovered bar can disconnect the
    # medial skeleton. Fill only the through-stroke inside the bar, joining
    # its native entry and exit corners. Never expand beyond covered ink.
    bars = {
        i - 1
        for c in log
        if c["kind"].startswith("parallel")
        for i in c["strokes"]
        if names[i - 1] == "横"
    }
    for h in sorted(bars):
        bar = polys[h]
        band = lineBand(bar, 0)
        if not band:
            continue
        base, top = band
        for i, p in enumerate(polys):
            if (
                names[i] != "撇"
                or not acceptable(p)
                or not (p.bounds[1] < base - 70 and p.bounds[3] > top + 70)
            ):
                continue
            if p.intersection(bar).area < 300:
                continue
            ends = [
                sorted(
                    x
                    for x, t in nodes
                    if abs(t - y) < 0.01
                    and p.distance(Point(x, y)) < 4
                    and bar.distance(Point(x, y)) < 0.1
                )
                for y in (base, top)
            ]
            if any(len(edge) != 2 for edge in ends):
                continue
            (a, b), (c, d) = ends
            if not (32 < b - a < 100 and 32 < d - c < 100 and abs(a - c) < 28 and abs(b - d) < 28):
                continue
            filled = p.union(Polygon([(a, base), (b, base), (d, top), (c, top)]))
            if filled.area - p.area > 30:
                commit("junction", [h, i], [bar, filled])
            # The adjacent 捺 may cover a notch below the bottom rail too.
            if names[i + 1 : i + 2] == ["捺"] and acceptable(polys[i + 1]):
                q = polys[i + 1]
                for x, y in nodes:
                    if not (
                        12 < base - y < 50
                        and b - 22 < x < b
                        and abs((d - b) / (top - base) - (b - x) / (base - y)) < 0.25
                    ):
                        continue
                    if (
                        max(
                            q.boundary.distance(Point(x, y)),
                            p.boundary.distance(Point(x, y)),
                        )
                        > 0.01
                    ):
                        continue
                    wedge = Polygon([(a, base), (b, base), (x, y)])
                    candidate = polys[i].union(wedge.intersection(q))
                    if candidate.area - polys[i].area > 30:
                        commit("junction", [i, i + 1], [candidate, q])


def _join_stem_heads(names, polys, lines, commit):
    for i in range(len(names) - 2):
        if names[i : i + 3] != ["横", "竖", "撇"]:
            continue
        bar, stem, falling = polys[i : i + 3]
        if not all(acceptable(g) for g in (bar, stem, falling)):
            continue
        pair = stem_seam(bar, stem, falling, lineBand(bar, 0), lineBand(stem, 1), lines)
        if pair:
            commit("stem-seam", [i + 1, i + 2], pair, rule="沿竖左缘平接撇头")
