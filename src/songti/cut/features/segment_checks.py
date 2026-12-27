"""Local evidence on the unmasked cut. Guides locate sections, never supply ink."""

from itertools import combinations

import numpy as np
import shapely as sh
from shapely.geometry import LineString, Point

from songti.cut.features import compound_geometry
from songti.cut.joins.seam_review import shared_edges, through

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
            return sh.get_coordinates(sh.line_interpolate_point(line, s, normalized=True))

        v = points(t + delta) - points(t - delta)
        lengths = np.linalg.norm(v, axis=1)
        if lengths.min() < 1:
            return None
        normal = np.column_stack((-v[:, 1], v[:, 0])) / lengths[:, None]
    centers = sh.get_coordinates(sh.line_interpolate_point(line, t, normalized=True))
    rays = sh.linestrings(np.stack((centers - 160 * normal, centers + 160 * normal), axis=1))
    chords = sh.intersection(poly, rays)
    # Multiple bands or a guide outside the visible body are inconclusive.
    # Do not measure across gaps, or convert an invalid sample to zero.
    if not np.all(sh.get_type_id(chords) == 1) or not np.all(
        sh.covers(chords, sh.points(centers)) | (sh.distance(chords, sh.points(centers)) < 0.01)
    ):
        return None
    widths = sh.length(chords)
    w = float(np.median(widths))
    if w < 5 or widths.min() < 2 or widths.max() >= 160:
        return None
    evidence = {"kind": kind, "width": round(w, 2)}
    # Compare both edges to the local chord between flanking stations.
    # A thickness jump caused by both edges drifting is weak evidence.
    ends = np.stack([sh.get_coordinates(sh.get_point(chords, j)) for j in (0, -1)], axis=1)
    if folded:
        # The transferred guide selects the leg. Measure the angle from
        # actual section midpoints, with three stations per end for stability.
        mid = ends.mean(axis=1)
        evidence["axis"] = (np.median(mid[-3:], axis=0) - np.median(mid[:3], axis=0)).tolist()
    jump = 0.0
    for i in range(3, len(t) - 3):
        if kind not in ("横", "竖") and widths[i - 3 : i + 4].max() > 2.5 * w:
            continue
        ref = (widths[i - 2] + widths[i + 2]) / 2
        if abs(widths[i - 2] - widths[i + 2]) > 0.20 * w:
            continue
        diff = abs(widths[i] - ref) / w
        if kind in ("横", "竖") and max(abs(widths[i + j] - w) for j in (-3, -2, 2, 3)) > 0.08 * w:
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
    width = a.bounds[axis + 2] - a.bounds[axis]
    length = a.bounds[3 - axis] - a.bounds[1 - axis]
    area = a.intersection(b).area
    # Two horizontal tips can share only a short diagonal. Require
    # sub-unit overlap and an exact continuation of that existing seam.
    tips = name == neighbor == "横" and 0.001 < area <= 1
    if length < 2 * width or not (tips or 1 < area < 0.03 * width**2):
        return
    old = shared_edges(a, b)
    if len(old) != 1 or old[0].length <= (10 if tips else 0.65 * width):
        return
    fixed = a.difference(b).simplify(1e-8)
    if fixed.geom_type != "Polygon" or fixed.interiors or not fixed.is_valid:
        return
    edges = shared_edges(fixed, b)
    if len(edges) != 1 or edges[0].length <= old[0].length:
        return
    edge = edges[0]
    if len(edge.simplify(0.05).coords) != 2 or edge.length > 1.25 * width:
        return
    if tips:
        left, right = sorted((a, b), key=lambda p: p.centroid.x)
        if (
            left.bounds[2] - edge.bounds[0] < 0.4 * width
            and edge.bounds[2] - right.bounds[0] < 0.4 * width
            and edge.buffer(1).covers(a.intersection(b))
        ):
            return fixed
        return
    lo, hi = edge.bounds[1 - axis], edge.bounds[3 - axis]
    if (
        edge.bounds[axis + 2] - edge.bounds[axis] >= width - 0.05
        and min(hi - a.bounds[1 - axis], a.bounds[3 - axis] - lo) < 0.7 * width
        and edge.buffer(0.15 * width).covers(a.intersection(b))
    ):
        return fixed


def exposed_cap(poly, neighbors, ink):
    """Require several points on the actual exposed underside of a curved serif."""
    x, y, X, Y = poly.bounds
    section = poly.intersection(
        LineString([(x - 1, Y - 0.33 * (Y - y)), (X + 1, Y - 0.33 * (Y - y))])
    )
    if section.geom_type != "LineString" or section.length < 1:
        return False
    right = section.bounds[2]
    points = [
        (a, b)
        for a, b in poly.exterior.coords
        if b > Y - 0.27 * (Y - y) and right < a < right + section.length
    ]
    if not points:
        return False
    reach = max(a for a, _ in points) - right
    if reach < 0.08 * section.length:
        return False
    lower = []
    for t in (0.15, 0.5, 0.85):
        a = right + reach * t
        cut = poly.intersection(LineString([(a, Y - 0.27 * (Y - y)), (a, Y + 1)]))
        if cut.is_empty:
            return False
        point = Point(a, cut.bounds[1])
        if (
            ink is not None
            and ink.boundary.distance(point) > 1
            or any(q.distance(point) < 0.25 for q in neighbors or ())
        ):
            return False
        lower.append(point.y)
    return (lower[0] + lower[2]) / 2 - lower[1] > 0.01 * section.length


def check(names, vectors, polys, guides, valid):
    evidence = [{} for _ in names]
    errors = {}
    peers = {"横": [], "竖": []}
    for i, (name, v, p, g, ok) in enumerate(zip(names, vectors, polys, guides, valid, strict=True)):
        if not ok or not v:
            continue
        if name == "横折钩" and v[0] == "类似横折":
            name = "横折"
        if name in compound_geometry.LEGS:
            try:
                local = compound_geometry.inspect(p, g, name)
                evidence[i]["compound"] = local
                # Experimental dev gate. Scores retain the location and the
                # local fraction for calibration on real rejected versions.
                if local["body"] > 0.15:
                    errors[i] = "笔身局部缺口或凸起"
                elif local["bend"] > 0.15:
                    errors[i] = "折部外缘凹陷"
            except (ValueError, sh.errors.GEOSException) as error:
                evidence[i]["location_error"] = str(error)
                errors[i] = "复合笔段无法可靠定位"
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
            (
                vectors[i][0] in ("横垂折", "垂竖折", "齐横直折")
                or (names[i] == "横折钩" and vectors[i][0] == "类似横折")
            )
            and abs(r.get("bend", 90) - 90) > 25
            and any(not 0.55 < m.get("relative", 1) < 1.65 for m in legs)
        ):
            errors[i] = "折角与同向笔段粗细异常"
    for i, j in combinations((t for t, ok in enumerate(valid) if ok), 2):
        p, q = polys[i], polys[j]
        if not p.intersects(q):
            continue
        cell = p.intersection(q)
        if cell.area <= 0.001 or through(p, q):
            continue
        straight = False
        for u, v in ((i, j), (j, i)):
            if clipped_terminal(polys[u], polys[v], names[u], names[v]) is not None:
                evidence[u]["contact"] = {
                    "neighbor": v + 1,
                    "area": round(cell.area, 3),
                    "straight_end": True,
                }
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
    points = np.rint((np.asarray(poly.exterior.coords) - origin) * 24 * 8 / 160).astype(np.int32)
    return cv2.fillPoly(np.zeros((24, 24), np.uint8), [points], 1, shift=3)


def head_hint(gate, k, name, poly, line):
    """An independent, visible vertical cap can break a retry tie only."""
    from songti.geometry import parse, shape

    if len(line) == 0 or not name.startswith("竖"):
        return None
    if not hasattr(gate, "head_patches"):
        gate.head_patches = []
        for key, (path, guide) in gate.originals.items():
            c, n, v, slot = gate.labels[int(key)]
            if not n.startswith("竖") or len(gate.members[n, tuple(v)]) < 5 or not guide:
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
    if len(nearest) < 2 or nearest[1][0] > 58 or len({item[3] for item in nearest[:2]}) != 1:
        return None
    diff, c, slot, h = nearest[0]
    return {"source": [c, slot], "serif": h, "difference": diff}


def dot_seam_spike(poly, contacts):
    """An acute return at the bottom of a dot must follow a shared cut to count."""
    if poly.geom_type != "Polygon" or not contacts:
        return
    x, y, X, Y = poly.bounds
    span = min(X - x, Y - y)
    if span <= 0:
        return
    # Coalesce collinear fragments, retaining narrow tips.
    vertices = np.asarray(poly.simplify(0.002 * span).exterior.coords)[:-1]
    i = int(vertices[:, 1].argmin())
    tip = vertices[i]
    arms = vertices[[(i - 1) % len(vertices), (i + 1) % len(vertices)]] - tip
    lengths = np.linalg.norm(arms, axis=1)
    if min(lengths) < 0.12 * span or min(arms[:, 1]) < 0.08 * span:
        return
    if np.prod(lengths) * np.cos(np.deg2rad(25)) >= arms[0] @ arms[1]:
        return
    for arm in arms:
        face = LineString([tip, tip + arm])
        for other in contacts:
            if (
                other.distance(Point(tip)) <= 0.005 * span
                and other.boundary.buffer(0.005 * span).covers(face)
                and not through(poly, other)
            ):
                return tip.tolist()


def straight_cap(poly, neighbors):
    """Exposed descending cap between two cuts, with a straight return to the shaft."""
    if not neighbors or poly.geom_type != "Polygon" or not poly.is_valid or poly.is_empty:
        return False
    x, y, X, Y = poly.bounds
    level = Y - 0.32 * (Y - y)
    rail = poly.intersection(LineString([(x - 1, level), (X + 1, level)]))
    if rail.geom_type != "LineString" or rail.length <= 1:
        return False
    right, width = rail.bounds[2], rail.length
    points = list(poly.simplify(0.05).exterior.coords)[:-1]
    i = max(range(len(points)), key=lambda j: points[j][1])
    a = points[i]
    for direction in (-1, 1):
        left, peak, base = (points[(i + j * direction) % len(points)] for j in (-1, 1, 2))
        run = peak[0] - a[0]
        if not (
            0.45 * width < run < 1.2 * width
            and 0.25 * run < Y - peak[1] < 0.65 * run
            and 0.03 * width < peak[0] - right < 0.35 * width
            and abs(base[0] - right) < 0.02 * width
            and 0.20 * width < peak[1] - base[1] < 0.85 * width
            and left[0] < a[0]
            and left[1] < Y
        ):
            continue
        cap = LineString([a, peak])
        if any(q.intersects(cap.interpolate(0.5, normalized=True)) for q in neighbors):
            continue
        left_side = LineString([left, a])
        r = LineString([peak, base])
        if any(q.boundary.buffer(0.05).covers(left_side) for q in neighbors) and any(
            q.boundary.buffer(0.05).covers(r) for q in neighbors
        ):
            return True
    return False
