"""Check the junctions, frames and serifs surrounding a proposed cut."""

from itertools import pairwise

from shapely.geometry import LineString, box

from songti.cut.features.corner_profile import exposed
from songti.cut.features.width_transition import band


def crossing_profile(row, part, ink, others):
    """Validate a sweep by tracing its two banks through a crossing."""
    from songti.cut.joins.seam_review import intervals, through

    fold = row["name"] == "撇折" and row["reason"] in ("整体差异", "局部差异")
    if not fold and not (row["name"] == "平撇" and row["reason"] == "头部两侧外伸异常"):
        return
    x, y, X, Y = part.bounds
    head = sorted(p[0] for p in part.exterior.coords if p[1] == Y)
    if fold:
        levels = band(part, 0)
        if not levels:
            return
        lo, hi = levels
        if not 22 < hi - lo < 38 or not 0.8 < (lo - y) / (hi - lo) < 1.4:
            return
        # Two native horizontal edges must extend from the turn to the serif.
        pts = list(part.simplify(0.1).exterior.coords)
        rails = [
            sorted((a[0], b[0]))
            for a, b in pairwise(pts)
            if a[1] == b[1] == hi and abs(a[0] - b[0]) > 200
        ]
        if len(rails) != 1:
            return
        start, end = rails[0]
        if not part.covers(box(start, lo, end, hi)) or not 40 < X - end < 160:
            return
        if not any(
            through(part, p) and p.intersection(box(start, lo, end, hi)).area > 1000 for p in others
        ):
            return
        X = end
        y = hi + 30
        Y -= 70
    elif not 50 < head[-1] - head[0] < 85 or not any(through(part, p) for p in others):
        return
    if Y - y < 90 or any(
        q.length > 95 or len(q.simplify(0.35).coords) > 2 for q in intervals(part, ink)
    ):
        return
    cuts = [
        part.intersection(LineString([(x - 1, t), (X + 1, t)]))
        for t in [y + (Y - y) * j / 10 for j in range(1, 10)]
    ]
    if any(q.is_empty or q.geom_type != "LineString" for q in cuts):
        return
    widths = [q.length for q in cuts]
    if fold:
        if not 48 < min(widths) <= max(widths) < 100 or max(widths) > 1.2 * min(widths):
            return
    elif not (45 < min(widths) and max(widths) < 110 and max(widths) < 1.7 * min(widths)):
        return
    slopes = [(b.centroid.x - a.centroid.x) * 10 / (Y - y) for a, b in pairwise(cuts)]
    if min(slopes) > 0.2 and max(slopes) < 3 and all(abs(a - b) < 0.7 for a, b in pairwise(slopes)):
        return {"profile": "交叉撇身双缘", "widths": widths}


def clipped_cap(part, ink, others):
    """Measure the short rail before a triangular serif clipped by a stem."""
    from songti.cut.joins.seam_review import intervals

    x, y, X, Y = part.bounds
    cuts = sorted(intervals(part, ink), key=lambda q: q.bounds[0])
    if len(cuts) != 2:
        return
    for q, side in zip(cuts, [x, X]):
        if (
            q.bounds[0] != side
            or q.bounds[2] != side
            or not any(s.boundary.buffer(0.2).covers(q) for s in others if s.boundary is not None)
        ):
            return
    pts = list(part.simplify(0.15).exterior.coords)
    top = max(pts, key=lambda t: t[1])
    upper = max(t for t in pts if t[0] == X)
    left = max(t for t in pts if t[0] == x)
    w = left[1] - y
    if not (
        22 < w < 38
        and 0.25 * w < cuts[1].length < w
        and y < upper[1] < left[1]
        and 1.15 * w < Y - left[1] < 2.3 * w
    ):
        return
    for u, h in pts:
        if abs(h - left[1]) > 0.01 or not 0.35 * w < u - x < 2 * w:
            continue
        if not 0.5 < (top[0] - u) / (Y - h) < 1.2 or not 0.6 < (X - top[0]) / (Y - upper[1]) < 1.6:
            continue
        roof = LineString([left, (u, h), top, upper])
        if (
            part.boundary.buffer(0.05 * w).covers(roof)
            and part.covers(box(x, y, u, h))
            and part.intersection(box(x, y, X, h)).convex_hull.area
            - part.intersection(box(x, y, X, h)).area
            < 0.2
        ):
            return w, u - x


def slanted_frame(g, ink, others):
    """Verify a flat seated end and both long banks of a slanted frame."""
    from songti.cut.joins.seam_review import intervals

    x, y, X, Y = g.bounds
    pts = list(g.simplify(0.05).exterior.coords)
    foot = sorted({u for u, v in pts if v == y})
    if len(foot) != 2 or not 45 < foot[1] - foot[0] < 85:
        return
    w = foot[1] - foot[0]
    joins = intervals(g, ink)
    if not any(e.bounds[1] == e.bounds[3] == y and abs(e.length - w) < 1 for e in joins):
        return
    if any(len(e.simplify(0.3).coords) != 2 or e.length > 1.25 * w for e in joins):
        return
    if not all(
        any(p.boundary is not None and p.boundary.buffer(0.3).covers(e) for p in others)
        for e in joins
    ):
        return
    u, h = max((a for a in pts if a[0] < x + w), key=lambda a: a[1])
    if not 25 < Y - h < 0.9 * w or h - y < 4 * w:
        return
    left = min(pts)
    height = h - left[1]
    if not 22 < height < 38 or not x < u < x + height:
        return
    peak = max(pts, key=lambda a: a[1])
    if not foot[0] < peak[0] < foot[1] + 0.5 * w or not foot[1] < X < foot[1] + 1.5 * w:
        return
    roof = g.intersection(box(u + 1, h - height - 2, foot[0] - w, h + 2))
    if (
        foot[0] - w - u < 2 * w
        or not roof.covers(box(u + 1, left[1] + 1, foot[0] - w, h))
        or roof.bounds[3] != h
        or roof.bounds[1] < left[1] - 2
    ):
        return
    span = h - y - height - 10
    sections = [
        g.intersection(LineString([(x, y + span * j / 10), (X, y + span * j / 10)]))
        for j in range(1, 11)
    ]
    if any(e.geom_type != "LineString" or e.is_empty or abs(e.length - w) > 2 for e in sections):
        return
    slope = (sections[-1].bounds[0] - foot[0]) / span
    if not 0.025 < slope < 0.3 or any(
        abs(e.bounds[0] - foot[0] - span * j * slope / 10) > 1 for j, e in enumerate(sections, 1)
    ):
        return
    return {"profile": "平接倾折", "slope": slope, "stem": w, "bar": height}


def seated_serif(part, ink, others):
    """Measure a raised cap ending against the next stem, using actual rail height."""
    from songti.cut.joins.seam_review import intervals

    h = band(part, 0)
    if not h:
        return
    lo, hi = h
    w = hi - lo
    x, y, X, Y = part.bounds
    if abs(y - lo) > 0.05 or not 24 < w < 36 or not 1.25 * w < Y - hi < 2.25 * w:
        return
    seams = intervals(part, ink)
    if not seams:
        return
    for q in seams:
        pts = list(q.simplify(0.2).coords)
        if len(pts) == 2:
            continue
        # A covered shoulder can rise inside the last crossing.
        if (
            len(pts) != 3
            or abs(pts[1][1] - hi) > 0.1
            or min(pts[0][1], pts[-1][1]) != hi
            or max(pts[0][1], pts[-1][1]) > hi + 0.32 * w
        ):
            return
    edge = max(seams, key=lambda q: q.bounds[2])
    if (
        X - edge.bounds[2] > 0.4
        or edge.length > 1.4 * w
        or edge.bounds[2] - edge.bounds[0] > 0.25 * w
    ):
        return
    if not any(
        solid_edge.boundary is not None and solid_edge.boundary.buffer(0.2).covers(edge)
        for solid_edge in others
    ):
        return
    pts = list(part.simplify(0.1).exterior.coords)
    peak = max(pts, key=lambda q: q[1])
    foot = [
        q for q in pts if 0.4 * w < peak[0] - q[0] < 1.45 * w and hi - 0.1 <= q[1] < hi + 0.32 * w
    ]
    if not foot or not w < X - peak[0] < 2.2 * w:
        return
    shoulder = max(foot)
    bar = box(x + w, lo, shoulder[0], hi)
    if bar.area < 5 * w * w or not part.covers(bar):
        return
    if (
        part.intersection(box(x, y, shoulder[0], Y))
        .difference(box(x, lo, shoulder[0], hi + 0.32 * w))
        .area
        > 0.01
    ):
        return
    tip = max(pts)
    if tip[1] > hi + 0.4 * w or tip[1] < lo:
        return
    if not part.boundary.buffer(0.13 * w).covers(LineString([shoulder, peak, tip])):
        return
    if any(
        q.length > 2.6 * w
        or (q is not edge and (q.bounds[1] < lo - 0.1 or q.bounds[3] > hi + 0.32 * w))
        for q in seams
    ):
        return
    return {"profile": "贴邻竖的横尾", "width": w, "cap": Y - hi}


def folded_contact(row, p, ink, others):
    """Verify the visible straight banks around a covered fold or crossed sweep."""
    from songti.cut.joins.seam_review import intervals, through

    form = row["features"][0]
    if form not in ("横弧撇", "横垂折"):
        return
    h = band(p, 0)
    if not h or not 24 < h[1] - h[0] < 35 or exposed(p, ink) < 0.82:
        return
    lo, hi = h
    x, y, _X, Y = p.bounds
    if form == "横弧撇":
        m = row.get("measurement", {})
        f = m.get("features", {})
        if (
            row["reason"] not in ("折后粗细异常", "折后倾角异常")
            or not all(
                f.get(key)
                for key in (
                    "折后粗细",
                    "末段粗细",
                    "折后转角",
                    "折后突变",
                    "折后倾角",
                    "折后弯度",
                )
            )
            or row.get("whole", 1) > 0.03
        ):
            return
        if not set(m.get("outliers", [])) <= {"折后粗细", "折后倾角", "折峰高度"}:
            return
        crosses = [q for q in others if q.intersection(p).area > 1]
        if len(crosses) != 1 or not through(p, crosses[0]) or exposed(p, ink) < 0.88:
            return
        cell = p.intersection(crosses[0])
        if not (
            cell.bounds[3] < lo
            and 0.5 < cell.area / f["折后粗细"] ** 2 < 2
            and any(q.touches(p) and q.bounds[1] >= Y - 0.1 for q in others)
        ):
            return
        if (
            1 < (Y - hi) / (hi - lo) < 2
            and 1.5 < f["折后粗细"] / (hi - lo) < 2.4
            and 0.48 < f["末段粗细"] / f["折后粗细"] < 0.8
            and f["折后转角"] < 6
            and f["折后突变"] < 1.12
            and 50 < f["折后倾角"] < 68
            and 8 < f["折后弯度"] < 22
        ):
            return {"profile": "折峰贴合与撇身交叉", "area": cell.area}
    if form == "横垂折" and row["reason"] == "局部差异" and row.get("whole", 1) < 0.02:
        v = band(p, 1)
        if not v or not 1.7 < (v[1] - v[0]) / (hi - lo) < 2.5 or not 0 < Y - hi < hi - lo:
            return
        a, b = v
        if not p.covers(box(x + hi - lo, lo, a, hi)) or not p.covers(box(a, y + hi - lo, b, lo)):
            return
        if any(q.intersection(p).area > 0.001 for q in others):
            return
        for c in intervals(p, ink):
            if (
                c.bounds[3] > Y - 0.5
                and c.bounds[2] > b
                and c.bounds[0] >= a
                and c.bounds[1] > lo
                and any(
                    q.boundary.buffer(0.2).covers(c) and q.bounds[3] > Y for q in others if q.area
                )
            ):
                return {"profile": "折峰被斜缘覆盖", "contact": c.length}
