"""Independent checks on the target ink after the normal contour retries."""

from shapely.geometry import Point, Polygon
from shapely.ops import linemerge

from engine.order_index import trace

# Only shape-fit or under-represented classes can request a second opinion.
# Never override missing ink, broken regions, ownership, or protrusion errors.
SOFT = {
    "头部两侧外伸异常",
    "整体差异",
    "局部差异",
    "横头错位异常",
    "折后弯度异常",
    "钩尖高度异常",
    "衬线回收异常",
    "左缘转角异常",
    "右缘转角异常",
    "竖段转角异常",
    "横段倾角异常",
    "竖段粗细异常",
    "折后粗细异常",
    "缺少同类样本",
    "仅有一笔独立样本",
    "笔段或覆盖区无法可靠定位",
}


def intervals(poly, ink):
    hidden = poly.boundary.difference(ink.boundary.buffer(0.15))
    if hidden.geom_type == "MultiLineString":
        hidden = linemerge(hidden)
    return [l for l in getattr(hidden, "geoms", [hidden]) if l.length > 0.5]


def through(a, b):
    for part, other in ((a, b), (b, a)):
        rest = part.difference(other)
        if sum(g.area > 100 for g in getattr(rest, "geoms", [rest])) < 2:
            return False
    return True


def evidence(poly, ink, neighbors, prior):
    if (
        poly.geom_type != "Polygon"
        or poly.interiors
        or poly.is_empty
        or not poly.is_valid
    ):
        return
    if poly.difference(ink).area > 0.001 or prior.is_empty:
        return
    sections = intervals(poly, ink)
    exposure = 1 - sum(l.length for l in sections) / poly.length

    # Separate true corners where ownership switches neighbors.
    def straight(line):
        if len(line.simplify(1.05).coords) == 2:
            return True
        if any(q.geom_type == "GeometryCollection" for q in neighbors):
            return False
        pieces = [line.intersection(q.boundary.buffer(0.2)) for q in neighbors]
        return sum(x.length > 2 for x in pieces) >= 2 and all(
            x.geom_type == "LineString" and len(x.simplify(0.5).coords) == 2
            for x in pieces
            if x.length > 2
        )

    if exposure < 0.70 or any(l.length > 125 or not straight(l) for l in sections):
        return
    for q in neighbors:
        if poly.intersection(q).area > 1 and not through(poly, q):
            return
    overlap = poly.intersection(prior).area / (poly.union(prior).area or 1)
    # A short seam surrounded by visible ink leaves less freedom to the donor.
    required = 0.86
    if exposure >= 0.83 and max((l.length for l in sections), default=0) <= 75:
        required = 0.75
    if (
        exposure >= 0.95
        and len(sections) <= 2
        and all(l.length <= 32 for l in sections)
    ):
        required = 0.67
    if overlap < required:
        return
    # All cut lines must correspond to a boundary on the projected prior,
    # including their interiors. A high IoU alone hides small missing ends.
    width = 2 * poly.area / poly.length
    corridor = prior.boundary.buffer(width * (0.95 if exposure >= 0.83 else 0.45))
    if any(
        not corridor.covers(line)
        and not (
            exposure >= 0.95
            and line.length < width * 0.65
            and all(ink.boundary.distance(Point(v)) < 0.5 for v in line.coords)
        )
        for line in sections
    ):
        return
    return {
        "exposure": round(exposure, 4),
        "agreement": round(overlap, 4),
        "seams": len(sections),
    }


def review(k, catalog, result, checks):
    final, shapes, _, matches, _, _, ink = result

    def key(c, i):
        name, label, t = catalog["characters"][c]["sequence"][i]
        stroke = catalog["models"][label]["glyph"]["strokes"][t]
        return name, trace(stroke)

    for match in matches:
        c = match["char"]
        if c in (k, "骨架") or match["count"] < 2:
            continue
        slots = match["slots"]
        if not any(checks[t - 1]["reason"] in SOFT for t in slots):
            continue
        if not all(
            key(k, t - 1) == key(c, match["source"] - 1 + j)
            for j, t in enumerate(slots)
        ):
            continue
        for t in slots:
            row = checks[t - 1]
            if row["reason"] not in SOFT or not row.get("features"):
                continue
            proof = evidence(
                final[t - 1],
                ink,
                [g for i, g in enumerate(final, 1) if i != t],
                shapes[t - 1],
            )
            if proof and row["reason"] == "头部两侧外伸异常":
                g = final[t - 1]
                if (
                    row["name"] != "竖钩"
                    or proof["agreement"] < 0.94
                    or g.boundary.hausdorff_distance(shapes[t - 1].boundary)
                    > 0.25 * 2 * g.area / g.length
                ):
                    continue
            if proof:
                row.update(seam_check=dict(previous=row["reason"], **proof), reason="")


def straighten(result, checks):
    """Retry short non-crossing contacts, conserving ink and native corners."""
    from contact_recut import neck

    final, *rest = result
    parts = list(final)
    log = []
    for i, row in enumerate(checks):
        if row["reason"] not in SOFT | {
            "非贯穿接触端重叠",
            "共用切分桥折返",
            "笔身粗细异常",
            "笔身局部宽度突变",
        }:
            continue
        for j, b in enumerate(parts):
            a = parts[i]
            if i == j or not a.intersects(b):
                continue
            shared = a.boundary.intersection(b.boundary)
            overlap = a.intersection(b).area
            if shared.geom_type == "MultiLineString":
                shared = linemerge(shared)
            bent = any(
                g.geom_type == "LineString"
                and g.length > 10
                and len(g.simplify(0.5).coords) > 2
                for g in getattr(shared, "geoms", [shared])
            )
            if through(a, b):
                # Only transfer the small triangular notch outside the crossing.
                for edge in shared_edges(a, b):
                    if (
                        edge.geom_type != "LineString"
                        or len(edge.simplify(0.5).coords) != 3
                    ):
                        continue
                    u, _v, w = edge.simplify(0.5).coords
                    patch = Polygon(edge.coords)
                    if (
                        not patch.is_valid
                        or not 1 < patch.area < 0.01 * min(a.area, b.area)
                        or abs(u[1] - w[1]) > 0.01
                        or not a.union(b).covers(patch)
                        or patch.intersection(a).area > 0.01
                        or patch.intersection(b).area < patch.area - 0.01
                    ):
                        continue
                    left, right = a.union(patch), b.difference(patch)
                    if all(
                        g.geom_type == "Polygon" and not g.interiors
                        for g in (left, right)
                    ):
                        parts[i], parts[j] = left, right
                        log.append(
                            {"rule": "共享横缘消除三角缺口", "strokes": [i + 1, j + 1]}
                        )
                        break
                continue
            long = shared.length > 125 and row["reason"] == "竖段转角异常"
            # A diagonal cutting the full length of the horizontal rail
            # leaves a triangular strip on the falling stroke.
            strip = (
                row["name"] == "横折"
                and checks[j]["name"] == "撇"
                and shared.length > 250
                and shared.length > 0.70 * (a.bounds[2] - a.bounds[0])
            )
            if not (strip or 1 < overlap < 0.20 * min(a.area, b.area) or bent or long):
                continue
            choices = []
            for left, right, line in neck(a, b, 5, 105, 60):
                delta = (
                    left.symmetric_difference(a).area
                    + right.symmetric_difference(b).area
                )
                x, y, X, Y = line.bounds
                if (
                    strip
                    and abs(y - Y) < 0.01
                    and 30 < X - x < 105
                    and abs(y - right.bounds[3]) < 0.01
                    and left.bounds[0] + 50 < x
                    and X + 50 < left.bounds[2]
                    and delta < 0.85 * min(a.area, b.area)
                ):
                    choices.append((delta, left, right, line))
                if 0.01 < delta < 0.22 * min(a.area, b.area) and (
                    line.hausdorff_distance(
                        shared if shared.length else a.intersection(b)
                    )
                    < 30
                    or (long and line.length < 35 and left.area < a.area)
                    or (
                        overlap > 1
                        and line.distance(a.intersection(b)) < 0.01
                        and delta < overlap * 1.01
                    )
                ):
                    choices.append((line.length + delta / 100, left, right, line))
            if choices:
                _, parts[i], parts[j], line = min(choices, key=lambda t: t[0])
                log.append(
                    {
                        "rule": "接触端凹角重连",
                        "strokes": [i + 1, j + 1],
                        "points": list(line.coords),
                    }
                )
    return (parts, *rest), log


def audit(checks, risks):
    for risk in risks:
        for t in risk["strokes"]:
            row = checks[t - 1]
            if not row["reason"]:
                row["reason"] = risk["rule"]
                row["ownership_check"] = risk["rule"]


def shared_edges(a, b):
    common = a.boundary.intersection(b.boundary)
    lines = [
        g
        for g in getattr(common, "geoms", [common])
        if g.geom_type == "LineString" and g.length
    ]
    if not lines:
        return []
    merged = linemerge(lines)
    return list(getattr(merged, "geoms", [merged]))


def crossing_tip(bar, sweep, cell):
    """Reproduce the tip repair from the exposed triangle and both lower banks."""
    from engine.joint_seam import solid
    from engine.overlap import recover_tip
    from engine.width_transition import band

    if not solid(cell) or not solid(bar) or not solid(sweep):
        return False
    lo, hi = cell.bounds[1::2]
    if (
        not 20 < hi - lo < 40
        or not 2 < sweep.bounds[3] - hi < 18
        or bar.bounds[2] - bar.bounds[0] < 4 * (hi - lo)
    ):
        return False
    rest = sweep.difference(bar)
    if rest.geom_type != "MultiPolygon" or len(rest.geoms) != 2:
        return False
    tip, body = sorted(rest.geoms, key=lambda g: g.area)
    if (
        tip.area > 100
        or tip.bounds[1] != hi
        or body.bounds[3] != lo
        or body.area < 10 * cell.area
    ):
        return False
    original = bar.union(tip)
    if not solid(original):
        return False
    verified = []

    def confirm(rule, ids, pair):
        if pair[0].equals(bar) and pair[1].equals(sweep):
            verified.append(True)
            return True

    recover_tip(["横", "捺"], [original, body], confirm, solid, band)
    return bool(verified)


def contact_risks(parts):
    from itertools import combinations

    for (i, a), (j, b) in combinations(enumerate(parts, 1), 2):
        if not a.area or not b.area or not a.intersects(b):
            continue
        cell = a.intersection(b)
        limit = 0.05 * (2 * a.area / a.length) * (2 * b.area / b.length)
        if cell.area > max(1, limit) and not (
            through(a, b) or crossing_tip(a, b, cell) or crossing_tip(b, a, cell)
        ):
            yield {"strokes": [i, j], "rule": "非贯穿接触端重叠"}
        elif any(
            l.length > 5 and len(l.simplify(0.5).coords) > 2 for l in shared_edges(a, b)
        ):
            yield {"strokes": [i, j], "rule": "共用切分桥折返"}


def weak_span(result):
    """Three adjacent weak fits inside one donor span warrant order retrieval."""
    parts, priors, _, matches, *_ = result
    for match in matches:
        if match["count"] < 3:
            continue
        weak = 0
        for t in match["slots"]:
            a, b = parts[t - 1], priors[t - 1]
            weak = weak + 1 if a.intersection(b).area < 0.60 * a.union(b).area else 0
            if weak >= 3:
                return True
    return False


def shoulder_partition(stem, hook, ink):
    """Recover a rail and the rising side of a serif hidden by a terminal stem."""
    from itertools import pairwise

    from engine.joint_seam import solid

    if not solid(stem) or not solid(hook) or not stem.touches(hook):
        return
    edges = shared_edges(stem, hook)
    if len(edges) != 1 or len(edges[0].coords) != 2:
        return
    left, right = sorted(edges[0].coords)
    x, y = left
    u, v = right
    span = u - x
    if not (y == stem.bounds[1] and 0 < v - y < span * 0.5):
        return
    pts = list(hook.exterior.coords)[:-1]
    if left not in pts or right not in pts:
        return
    i = pts.index(left)
    step = 1 if pts[(i + 1) % len(pts)] == right else -1
    if pts[(i + step) % len(pts)] != right:
        return
    start = pts[(i - step) % len(pts)]
    high, peak = pts[(i + 2 * step) % len(pts)]
    # A real horizontal shaft has an opposite parallel edge below the seam.
    if not (
        start[1] == y
        and x - start[0] > span
        and high > u
        and 0.65 < (peak - v) / (high - u) < 1.65
        and span * 0.35 < peak - y < span
    ):
        return
    if not any(
        a[1] == b[1]
        and span * 0.32 < y - a[1] < span * 0.65
        and min(a[0], b[0]) < x
        and max(a[0], b[0]) > x + 0.75 * span
        for a, b in zip(pts, pts[1:] + pts[:1])
    ):
        return
    joint = (round(u - (v - y) * (high - u) / (peak - v), 6), y)
    if joint[0] <= x + span * 0.5:
        return
    patch = Polygon([left, joint, right])
    if not hook.covers(patch) or not ink.covers(patch):
        return

    # Replace only this shared chord. Preserve all exterior vertices.
    def insert(g):
        ring = list(g.exterior.coords)
        for j, (a, b) in enumerate(pairwise(ring)):
            if {a, b} == {left, right}:
                return Polygon(ring[: j + 1] + [joint] + ring[j + 1 :])

    a, b = insert(stem), insert(hook)
    if a is None or b is None or not solid(a) or not solid(b) or not a.touches(b):
        return
    if a.union(b).symmetric_difference(stem.union(hook)).area > 0.001:
        return
    return a, b, (left, joint, right)
