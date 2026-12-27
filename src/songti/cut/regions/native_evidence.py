"""Use native edge measurements to rank proposed cuts for short arms and rare forms."""

from itertools import pairwise
from math import hypot

from shapely.geometry import LineString, box
from shapely.ops import linemerge

from songti.cut.features.corner_profile import exposed
from songti.cut.features.width_transition import band


def native_fold_foot(part, ink):
    """Verify the final exposed foot against the font, without fitting a template."""
    rails = band(part, 1)
    if not rails or ink is None:
        return False
    left, right = rails
    width = right - left
    bottom = part.bounds[1]
    # The bottom arc must be original ink, not an internal cut across a hook.
    # Sample the underside away from either rail and check the whole arc.
    strip = box(left + 0.05 * width, bottom - width, right - 0.05 * width, bottom + 0.55 * width)
    arc = part.boundary.intersection(strip)
    if arc.geom_type == "MultiLineString":  # SVG start point inside the foot
        arc = linemerge(arc)
    if arc.geom_type != "LineString" or arc.is_empty or arc.length < 0.89 * width:
        return False
    if not ink.boundary.buffer(0.5).covers(arc):
        return False
    chord = LineString([arc.coords[0], arc.coords[-1]])
    return arc.hausdorff_distance(chord) > 0.02 * width


def cap(part, ink, lo, hi):
    """Separate the whole horizontal run from the projecting terminal."""
    pts = list(part.simplify(0.03).exterior.coords)
    rails = [
        sorted((a, b))
        for a, b in pairwise(pts)
        if abs(a[1] - hi) < 0.05 and abs(b[1] - hi) < 0.05 and abs(a[0] - b[0]) > 10
    ]
    if len(rails) != 1:
        return
    a, b = rails[0]
    peak = max((q for q in pts if q[0] >= b[0]), key=lambda p: p[1])
    tip = max(pts)
    height = peak[1] - hi
    width = hi - lo
    if not (
        20 < width < 40
        and 1.25 < height / width < 2.6
        and 0.5 < (peak[0] - b[0]) / height < 1.25
        and 0.8 < (tip[0] - peak[0]) / height < 1.8
        and lo < tip[1] < hi
    ):
        return
    # The descending side can be a shallow Bezier. Check the actual
    # shoulder, crest and return against the font, not the chord alone.
    roof = LineString([b, peak, tip])
    edge = part.boundary.intersection(box(b[0] + 0.1, lo - 1, tip[0] + 1, peak[1] + 1))
    if (
        not part.boundary.buffer(0.09 * width).covers(roof)
        or edge.difference(ink.boundary.buffer(0.2)).length > 1
    ):
        return
    if not part.covers(box(a[0] + 0.1, lo + 0.1, b[0], hi - 0.1)):
        return
    return a, b


def horizontal(part, ink, others):
    x, y, _X, Y = part.bounds
    pts = list(part.simplify(0.03).exterior.coords)
    levels = {
        a[1]
        for a, b in pairwise(pts)
        if abs(a[1] - b[1]) < 0.01 and 20 < a[1] - y < 40 and abs(a[0] - b[0]) > 10
    }
    if len(levels) != 1:
        return
    hi = levels.pop()
    arms = cap(part, ink, y, hi)
    if not arms:
        return
    a, b = arms
    x0 = min(u for u, v in pts if abs(v - y) < 0.05)
    if abs(a[0] - x0) >= hi - y or abs(min(x0, a[0]) - x) > 0.05:
        return
    seam = LineString([(x0, y), a])
    if not any(q.boundary.buffer(0.1).covers(seam) for q in others if q.boundary is not None):
        return
    if part.convex_hull.area - part.area > 0.5 * (Y - hi) * (b[0] - x) + 5:
        return
    if exposed(part, ink) < 0.75:
        return
    return hi - y, b[0] - a[0]


def rare(name, form, part, ink):
    if name == "竖折折":
        return double_stem(part, ink)
    if form not in ("类似竖提", "垂竖提") and name != "横折折折":
        return
    fraction = exposed(part, ink)
    if fraction < 0.85:
        return
    xs = band(part, 1)
    if not xs:
        return
    left_side, r = xs
    w = r - left_side
    x, y, X, Y = part.bounds
    pts = list(part.simplify(2).exterior.coords)
    if name == "横折折折":
        # Two successive rightward steps with paired vertical rails.
        hs = sorted(
            (a[1], min(a[0], b[0]), max(a[0], b[0]))
            for a, b in pairwise(pts)
            if abs(a[1] - b[1]) < 2 and abs(a[0] - b[0]) > w * 1.4
        )
        vs = sorted(
            (a[0], min(a[1], b[1]), max(a[1], b[1]))
            for a, b in pairwise(pts)
            if abs(a[0] - b[0]) < 1 and abs(a[1] - b[1]) > w * 2
        )
        if len(hs) != 4 or len(vs) != 4 or fraction < 0.95:
            return
        for i in (0, 2):
            if not (
                0.32 * w < hs[i + 1][0] - hs[i][0] < 0.62 * w
                and 0.85 * w < vs[i + 1][0] - vs[i][0] < 1.15 * w
            ):
                return
        if not (
            hs[2][2] <= vs[1][0] + w < hs[0][2] and vs[0][1] > vs[2][1] and vs[0][2] > vs[2][2]
        ):
            return
    else:
        if not (
            45 < w < 90
            and 1.25 * w < X - r < 4.5 * w
            and 2 * w < Y - y < 12 * w
            and left_side - x < 0.85 * w
        ):
            return
        # Both edges of the rising arm must converge to a short tip.
        edges = []
        for a, b in pairwise(pts):
            a, b = sorted((a, b))
            if b[0] < X - 0.55 * w or b[0] - a[0] < w:
                continue
            slope = (b[1] - a[1]) / (b[0] - a[0])
            if 0.2 < slope < 1.2:
                edges.append((a, b, slope))
        if len(edges) != 2:
            return
        (a, b, u), (_c, d, v) = sorted(edges, key=lambda e: e[1][1], reverse=True)
        if not (
            abs(a[0] - r) < 0.15 * w
            and 0.65 * w < a[1] - y < 2.2 * w
            and u < v
            and 0.15 * w < hypot(b[0] - d[0], b[1] - d[1]) < 0.6 * w
        ):
            return
        if not part.buffer(0.1).covers(box(left_side, a[1] + 1, r, Y - 0.8 * w)):
            return
        if not all(
            abs(q[0] - left_side) < 1 or abs(q[0] - r) < 1
            for q in pts
            if max(b[1], d[1]) + 1 < q[1] < Y - w
        ):
            return
    return {"exposed": round(fraction, 4), "shaft": round(w, 2)}


def joined_rails(name, reason, part, ink, others):
    """Measure complete runs when contacts obscure the usual landmarks."""
    from songti.cut.joins.seam_review import intervals

    allowed = {
        "横折": {"局部差异", "折峰高度异常"},
        "横折钩": {"笔段或覆盖区无法可靠定位", "折峰高度异常"},
        "横折折": {"缺少同类样本"},
        "竖折": {"笔段或覆盖区无法可靠定位"},
        "撇": {"笔段或覆盖区无法可靠定位"},
    }
    if (
        reason not in allowed.get(name, ())
        or part.geom_type != "Polygon"
        or part.is_empty
        or part.interiors
    ):
        return
    seams = intervals(part, ink)
    if not seams or any(
        len(q.simplify(0.25).coords) != 2
        or q.length > 100
        or not any(p.boundary.buffer(0.4).covers(q) for p in others if p.boundary is not None)
        for q in seams
    ):
        return
    x, y, X, Y = part.bounds
    if name == "撇":
        # A tiny sweep terminating flush on a bar, with both banks native.
        if (
            len(seams) != 1
            or abs(seams[0].bounds[3] - y) > 0.1
            or not 55 < Y - y < 95
            or not 1.3 < (X - x) / (Y - y) < 2
            or not 0.5 < seams[0].length / (Y - y) < 0.9
        ):
            return
        cuts = [
            part.intersection(LineString([(x - 1, y + t * (Y - y)), (X + 1, y + t * (Y - y))]))
            for t in (0.05, 0.2, 0.34, 0.48)
        ]
        if all(c.geom_type == "LineString" and not c.is_empty for c in cuts) and all(
            a.centroid.x < b.centroid.x and 0.9 * a.length < b.length < 1.6 * a.length
            for a, b in pairwise(cuts)
        ):
            return {"profile": "平接短段", "depth": Y - y}
        return
    h = band(part, 0)
    if not h:
        return
    lo, hi = h
    w = hi - lo
    if not 22 < w < 38:
        return
    if name == "竖折":
        if not (
            1.0 * w < lo - y < 1.6 * w
            and Y - hi > 6 * w
            and len(seams) >= 2
            and any(q.bounds[1] == Y for q in seams)
            and any(q.bounds[0] > X - w and abs(q.length - w) < 2 for q in seams)
        ):
            return
        arm = part.intersection(box(x, hi + w, X, Y))
        if arm.geom_type != "Polygon" or arm.area / arm.convex_hull.area < 0.94:
            return
        if not 1.8 * w < arm.area / (Y - hi) < 2.6 * w or X - arm.bounds[2] < 4 * w:
            return
        rail = box(arm.bounds[2], lo, X - w, hi)
        if (
            part.covers(rail)
            and part.intersection(box(arm.bounds[2], y, X, Y))
            .difference(box(arm.bounds[2], lo, X, hi))
            .area
            < 0.01
        ):
            return {"profile": "两端平接折", "width": w}
        return
    v = band(part, 1)
    if not v:
        return
    a, b = v
    d = b - a
    if not 1.65 * w < d < 2.65 * w:
        return
    bottom = y
    if name == "横折折":
        if X - b < 2 * d or not part.covers(box(b, lo, X, hi)):
            return
        bottom = hi
        cut = part.intersection(box(x, hi + d, X, Y))
        if cut.geom_type != "Polygon" or cut.is_empty:
            return
        upper = band(cut, 0)
        if not upper or abs(upper[1] - upper[0] - w) > 2:
            return
        lo, hi = upper
    if not (a - x > 2 * d and lo - bottom > 3 * d and 0.35 * w < Y - hi < 2 * w):
        return
    rail = box(x + w, lo, a - 0.5 * d, hi)
    stem = box(a, bottom + 2 * d, b, lo - 0.5 * d)
    if (
        not part.covers(rail)
        or not part.covers(stem)
        or not part.covers(box(a, lo - 0.5 * d, a + 0.2 * d, hi))
    ):
        return
    # Neither run may have branches, including small attached fragments.
    envelope = (
        box(x, lo, b, hi)
        .union(box(a, bottom, b, lo))
        .union(box(a - 0.5 * d, lo - 0.5 * d, b + 0.9 * d, Y))
    )
    if name == "横折折":
        envelope = envelope.union(box(a - d, bottom - 2.2 * w, X, bottom + 0.4 * d))
    elif reason == "折峰高度异常" and name == "横折钩":
        envelope = envelope.union(box(a - 3 * d, y, b, y + 2 * d))
    if part.difference(envelope).area > 0.01:
        return
    clipped = any(q.bounds[1] < lo and q.bounds[3] > hi and abs(q.bounds[2] - b) < 1 for q in seams)
    if (
        name != "横折折"
        and not clipped
        and (
            reason != "笔段或覆盖区无法可靠定位"
            or not b < X < b + d
            or not part.covers(box(a, y + d, b, lo - d))
        )
    ):
        return
    if any(q.bounds[1] < bottom + 0.5 * d for q in seams) and name != "横折折":
        return
    return {"profile": "完整横竖双缘", "bar": w, "stem": d, "clipped": clipped}


def double_stem(p, ink):
    """Check two vertical runs on opposite sides of the same connecting bar."""
    if exposed(p, ink) < 0.95:
        return
    h = band(p, 0)
    if not h:
        return
    lo, hi = h
    x, y, X, Y = p.bounds
    if min(lo - y, Y - hi) < 6 * (hi - lo):
        return
    left = p.intersection(box(x, hi + 60, X, Y))
    right = p.intersection(box(x, y, X, lo - 60))
    if any(q.geom_type != "Polygon" or q.is_empty for q in (left, right)):
        return
    a, b = band(left, 1) or (0, 0)
    c, d = band(right, 1) or (0, 0)
    if not (45 < b - a < 85 and abs((b - a) - (d - c)) < 3 and c - b > 2 * (b - a)):
        return
    if not (
        p.covers(box(a, hi + 10, b, Y - 65))
        and p.covers(box(c, y + 50, d, lo - 14))
        and p.covers(box(b + 15, lo, c - 15, hi))
    ):
        return
    extra = p.difference(box(a, hi, b, Y).union(box(c, y, d, lo)).union(box(a, lo, d, hi)))
    allowed = (
        box(a, Y - 65, b + 50, Y)
        .union(box(a - 55, lo - 55, b + 15, hi + 20))
        .union(box(c - 15, lo - 20, d + 55, hi + 55))
    )
    if extra.difference(allowed).area < 0.001:
        return {"profile": "双竖折段", "left": b - a, "right": d - c, "bar": hi - lo}
