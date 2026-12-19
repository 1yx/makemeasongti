"""Local evidence on the unmasked cut. Guides locate sections, never supply ink."""

from itertools import combinations

import numpy as np
import shapely as sh
from shapely.geometry import LineString, Point

from engine.seam_review import shared_edges, through

FOLDS = {"横折": "横竖", "竖折": "竖横", "横折钩": "横竖"}
# Only the central shaft of these forms was tested. Do not traverse a hook
# or the stem/return of a water radical with the same width profile.
STRAIGHT = {"齐横": "横", "垂竖": "竖", "变宽垂竖": "竖"}
CURVES = {"撇", "捺", "点"}


def segments(name, form, guide):
    p = np.asarray(guide, dtype=float)
    if p.ndim != 2 or len(p) < 2 or p.shape[1] != 2 or not np.isfinite(p).all():
        return []
    if name in FOLDS:
        # Extremum in the outside diagonal direction of the first turn.
        i = int(np.argmax(p.sum(axis=1) * (-1 if name == "竖折" else 1)))
        if not 0 < i < len(p) - 1:
            return []
        return list(zip(FOLDS[name], (p[: i + 1], p[i:]), strict=True))
    if form in STRAIGHT:
        return [(STRAIGHT[form], p)]
    if name in CURVES or (name == "提" and form in ("常规提", "齐提")):
        return [(name, p)]
    return []


def measure(poly, guide, kind, folded=False):
    line = LineString(guide)
    if line.length < 30:
        return None
    # Leave both decorations and the bend out of the body measurements.
    a, b = (0.25, 0.60) if folded else (0.16, 0.84)
    t = np.linspace(a, b, 17)
    if kind in ("横", "竖"):
        axis = int(kind == "竖")
        along = guide[-1] - guide[0]
        if abs(along[axis]) < 25 or abs(along[1 - axis]) > 0.65 * abs(along[axis]):
            return None
        normal = np.tile(np.eye(2)[1 - axis], (len(t), 1))
    else:
        # One robust direction per window avoids measuring the length of
        # the stroke at a kink in an approximate transferred guide.
        delta = min(0.09, 15 / line.length)

        def points(s):
            return sh.get_coordinates(
                sh.line_interpolate_point(line, s, normalized=True)
            )

        v = points(t + delta) - points(t - delta)
        lengths = np.linalg.norm(v, axis=1)
        if lengths.min() < 1:
            return None
        normal = np.column_stack((-v[:, 1], v[:, 0])) / lengths[:, None]
    centers = sh.get_coordinates(sh.line_interpolate_point(line, t, normalized=True))
    rays = sh.linestrings(
        np.stack((centers - 160 * normal, centers + 160 * normal), axis=1)
    )
    chords = sh.intersection(poly, rays)
    # Multiple bands or a guide outside the visible body are inconclusive.
    # Do not measure across gaps, or convert an invalid sample to zero.
    if not np.all(sh.get_type_id(chords) == 1) or not np.all(
        sh.covers(chords, sh.points(centers))
        | (sh.distance(chords, sh.points(centers)) < 0.01)
    ):
        return None
    widths = sh.length(chords)
    w = float(np.median(widths))
    if w < 5 or widths.min() < 2 or widths.max() >= 160:
        return None
    evidence = {"kind": kind, "width": round(w, 2)}
    # Compare both edges to the local chord between flanking stations.
    # A thickness jump caused by both edges drifting is weak evidence.
    ends = np.stack(
        [sh.get_coordinates(sh.get_point(chords, j)) for j in (0, -1)], axis=1
    )
    if folded:
        # The transferred guide selects the leg. Measure the angle from
        # actual section midpoints, with three stations per end for stability.
        mid = ends.mean(axis=1)
        evidence["axis"] = (
            np.median(mid[-3:], axis=0) - np.median(mid[:3], axis=0)
        ).tolist()
    jump = 0.0
    for i in range(3, len(t) - 3):
        if kind not in ("横", "竖") and widths[i - 3 : i + 4].max() > 2.5 * w:
            continue
        ref = (widths[i - 2] + widths[i + 2]) / 2
        if abs(widths[i - 2] - widths[i + 2]) > 0.20 * w:
            continue
        diff = abs(widths[i] - ref) / w
        if (
            kind in ("横", "竖")
            and max(abs(widths[i + j] - w) for j in (-3, -2, 2, 3)) > 0.08 * w
        ):
            continue
        if diff < 0.18:
            continue
        shifts = np.abs((ends[i] - (ends[i - 2] + ends[i + 2]) / 2) @ normal[i]) / w
        if shifts.min() < 0.08 and shifts.max() > 0.8 * diff:
            jump = max(jump, float(diff))
    if jump:
        evidence["excursion"] = round(jump, 3)
    return evidence


def clipped_terminal(a, b, name, neighbor=None):
    """A short overlap continuing a straight end seam to the opposite rail."""
    if name not in ("竖", "横") or through(a, b):
        return
    axis = int(name == "横")
    width = a.bounds[axis+2] - a.bounds[axis]
    length = a.bounds[3-axis] - a.bounds[1-axis]
    area = a.intersection(b).area
    # Two horizontal tips can share only a short diagonal. Require
    # sub-unit overlap and an exact continuation of that existing seam.
    tips = name == neighbor == "横" and .001 < area <= 1
    if length < 2*width or not (tips or 1 < area < .03*width**2):
        return
    old = shared_edges(a, b)
    if len(old) != 1 or old[0].length <= (10 if tips else .65*width):
        return
    fixed = a.difference(b).simplify(1e-8)
    if fixed.geom_type != "Polygon" or fixed.interiors or not fixed.is_valid:
        return
    edges = shared_edges(fixed, b)
    if len(edges) != 1 or edges[0].length <= old[0].length:
        return
    edge = edges[0]
    if len(edge.simplify(.05).coords) != 2 or edge.length > 1.25*width:
        return
    if tips:
        left, right = sorted((a,b), key=lambda p: p.centroid.x)
        if (left.bounds[2]-edge.bounds[0] < .4*width
                and edge.bounds[2]-right.bounds[0] < .4*width
                and edge.buffer(1).covers(a.intersection(b))):
            return fixed
        return
    lo, hi = edge.bounds[1-axis], edge.bounds[3-axis]
    if (edge.bounds[axis+2]-edge.bounds[axis] >= width-.05
            and min(hi-a.bounds[1-axis], a.bounds[3-axis]-lo) < .7*width
            and edge.buffer(.15*width).covers(a.intersection(b))):
        return fixed


def check(names, vectors, polys, guides, valid):
    evidence = [{} for _ in names]
    errors = {}
    peers = {"横": [], "竖": []}
    for i, (name, v, p, g, ok) in enumerate(
        zip(names, vectors, polys, guides, valid, strict=True)
    ):
        if not ok or not v:
            continue
        legs = segments(name, v[0], g)
        if not legs:
            continue
        measures = [measure(p, line, kind, len(legs) > 1) for kind, line in legs]
        if not all(measures):
            continue
        evidence[i]["segments"] = measures
        if any(m.get("excursion", 0) > 0.32 for m in measures):
            errors[i] = "笔身局部宽度突变"
        if len(legs) == 1:
            m = measures[0]
            if m["kind"] in peers:
                peers[m["kind"]].append(m["width"])
        else:
            x, y = [np.asarray(m.pop("axis")) for m in measures]
            if min(np.linalg.norm(x), np.linalg.norm(y)) > 5:
                angle = np.degrees(np.arctan2(abs(x[0] * y[1] - x[1] * y[0]), x @ y))
                evidence[i]["bend"] = round(float(angle), 2)
    for i, r in enumerate(evidence):
        legs = r.get("segments", [])
        if len(legs) != 2:
            continue
        for m in legs:
            same = peers[m["kind"]]
            if same:
                m["relative"] = round(float(m["width"] / np.median(same)), 3)
        # Atypical angles and widths alone are allowed, especially in
        # slanted folds. Require corroboration from the actual ink.
        if (
            vectors[i][0] in ("横垂折", "垂竖折", "齐横直折")
            and abs(r.get("bend", 90) - 90) > 25
            and any(not 0.55 < m.get("relative", 1) < 1.65 for m in legs)
        ):
            errors[i] = "折角与同向笔段粗细异常"
    for i, j in combinations((t for t, ok in enumerate(valid) if ok), 2):
        p, q = polys[i], polys[j]
        if not p.intersects(q):
            continue
        cell = p.intersection(q)
        if cell.area <= .001 or through(p, q):
            continue
        straight = False
        for u, v in ((i, j), (j, i)):
            if clipped_terminal(polys[u], polys[v], names[u], names[v]) is not None:
                evidence[u]["contact"] = {"neighbor": v+1, "area": round(cell.area, 3),
                                          "straight_end": True}
                errors.setdefault(u, "非贯穿接触端重叠")
                straight = True
                break
        if straight or cell.area <= 1:
            continue
        # Ignore remote overlaps from another crossing of the same two paths.
        if p.boundary.intersection(q.boundary).length < 16:
            continue
        for u, v in ((i, j), (j, i)):
            if len(guides[u]) < 2 or len(guides[v]) < 2:
                continue
            line = LineString(guides[v])
            if line.length < 30:
                continue
            for end in (0, -1):
                point = Point(guides[u][end])
                if (
                    max(p.boundary.distance(point), q.boundary.distance(point)) > 2
                    or not 0.2 < line.project(point, normalized=True) < 0.8
                ):
                    continue
                area = cell.intersection(point.buffer(70)).area
                if area > 1:
                    evidence[u]["contact"] = {"neighbor": v + 1, "area": round(area, 3)}
                    errors[u] = "非贯穿接触端重叠"
    return evidence, errors


def head_patch(poly, anchor):
    """Use the same 160-unit window as the cross-name ablation."""
    import cv2

    origin = np.asarray(anchor) - [80, 108]
    points = np.rint((np.asarray(poly.exterior.coords) - origin) * 24 * 8 / 160).astype(
        np.int32
    )
    return cv2.fillPoly(np.zeros((24, 24), np.uint8), [points], 1, shift=3)


def head_hint(gate, k, name, poly, line):
    """An independent, visible vertical cap can break a retry tie only."""
    from engine.outlines import parse, shape

    if len(line) == 0 or not name.startswith("竖"):
        return None
    if not hasattr(gate, "head_patches"):
        gate.head_patches = []
        for key, (path, guide) in gate.originals.items():
            c, n, v, slot = gate.labels[int(key)]
            if (
                not n.startswith("竖")
                or len(gate.members[n, tuple(v)]) < 5
                or not guide
            ):
                continue
            p = shape(parse(path))
            if p.geom_type == "Polygon" and not p.is_empty:
                gate.head_patches.append((c, n, slot, v[1], head_patch(p, guide[0])))
    patch = head_patch(poly, line[0])
    nearest = sorted(
        (int(np.count_nonzero(img != patch)), c, slot, h)
        for c, n, slot, h, img in gate.head_patches
        if c != k and n != name
    )
    if (
        len(nearest) < 2
        or nearest[1][0] > 58
        or len({item[3] for item in nearest[:2]}) != 1
    ):
        return None
    diff, c, slot, h = nearest[0]
    return {"source": [c, slot], "serif": h, "difference": diff}
