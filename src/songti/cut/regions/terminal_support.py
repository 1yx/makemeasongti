"""Measure native support for stroke endings, hooks and angled bars."""

from itertools import pairwise

from shapely.geometry import LineString, box

from songti.cut.features.corner_profile import exposed
from songti.cut.features.width_transition import band
from songti.cut.regions.native_evidence import cap


def native_terminal(row, p, ink, others):
    """A single contact. Verify the two banks on each side of the shared cut."""
    from math import dist

    from songti.cut.joins.seam_review import intervals

    name = row["name"]
    reason = row["reason"]
    form = row["features"][0]
    if name == "撇" and reason == "头部切面异常" and form == "长撇":
        cuts = intervals(p, ink)
        if len(cuts) != 1 or exposed(p, ink) < 0.93:
            return
        cut = cuts[0]
        x, y, X, Y = p.bounds
        widths = row.get("measurement", {}).get("width", [])
        if (
            len(widths) >= 6
            and all(a > b for a, b in pairwise(widths))
            and 0.25 < widths[-1] / widths[0] < 0.55
            and 0.2 < cut.length / widths[0] < 0.65
            and abs(cut.bounds[0] - X) < 0.1
            and Y - cut.bounds[1] < widths[0]
            and row.get("whole", 1) < row["limits"][0]
            and row["local"] < row["limits"][1]
            and any(
                q.touches(p) and q.buffer(0.2).covers(cut) and q.bounds[3] > Y and q.bounds[1] < y
                for q in others
            )
        ):
            return {"profile": "撇首衬线贴竖边", "contact": cut.length}
    if name == "竖折" and form == "倾竖折" and reason == "竖段倾角异常":
        from songti.cut.joins.seam_review import through

        h = band(p, 0)
        if (
            not h
            or not cap(p, ink, *h)
            or row.get("measurement", {}).get("outliers") != ["折后倾角"]
        ):
            return
        lo, hi = h
        cuts = intervals(p, ink)
        if len(cuts) != 2 or not any(
            through(p, q) and all(q.buffer(0.2).covers(c) for c in cuts) for q in others
        ):
            return
        if not all(
            any(abs(c.bounds[1] - y) < 0.1 and abs(c.bounds[3] - y) < 0.1 for c in cuts) for y in h
        ):
            return
        levels = []
        for t in (0.3, 0.4, 0.5, 0.65, 0.8):
            y = hi + t * (p.bounds[3] - hi)
            line = p.intersection(LineString([(p.bounds[0] - 1, y), (p.bounds[2] + 1, y)]))
            if line.geom_type != "LineString" or not 1.5 * (hi - lo) < line.length < 2.4 * (
                hi - lo
            ):
                return
            levels.append(line)
        if all(
            0 < (v.centroid.x - u.centroid.x) / (v.centroid.y - u.centroid.y) < 0.32
            and abs(u.length - v.length) < 0.1 * u.length
            for u, v in pairwise(levels)
        ):
            return {"native_slant": [round(s.centroid.x, 2) for s in levels]}
    if name not in ("点", "横撇", "捺", "撇") or reason not in (
        "笔段或覆盖区无法可靠定位",
        "缺少同类样本",
        "头部切面异常",
    ):
        return
    cuts = intervals(p, ink)
    exposure = 1 - sum(c.length for c in cuts) / p.length
    if name == "点" and len(cuts) == 2:
        start, end = sorted(cuts, key=lambda c: c.bounds[3], reverse=True)
        x, y, X, Y = p.bounds
        # Head flush with a bar, foot resting on the sloping cap of a stem.
        if (
            start.bounds[1] == start.bounds[3] == Y
            and abs(end.bounds[1] - y) < 0.3
            and len(end.simplify(0.1).coords) == 2
            and end.bounds[3] - y < 0.1 * (Y - y)
            and 0.75 < (X - x) / (Y - y) < 1.25
            and 0.4 < start.length / (X - x) < 0.7
            and 0.18 < end.length / (X - x) < 0.43
            and exposure > 0.71
            and p.area / p.convex_hull.area > 0.91
            and p.area / ((X - x) * (Y - y)) > 0.55
            and all(p.intersection(q).area < 0.001 for q in others)
            and any(q.bounds[1] == Y and q.buffer(0.2).covers(start) for q in others if q.area)
            and any(
                q.bounds[3] < y + 0.1 * (Y - y)
                and q.bounds[1] < y - (Y - y)
                and q.buffer(0.2).covers(end)
                for q in others
                if q.area
            )
        ):
            return {"seated_dot": [start.length, end.length]}
        if (
            end.bounds[1] == end.bounds[3] == p.bounds[1]
            and end.length < 0.2 * (p.bounds[2] - p.bounds[0])
            and any(
                band(o, 0) and o.boundary.buffer(0.1).covers(end)
                for o in others
                if o.geom_type == "Polygon" and o.area
            )
        ):
            cuts = [start]
    if len(cuts) != 1 or len(cuts[0].simplify(0.05).coords) != 2:
        return
    cut = cuts[0]
    neighbors = [
        q
        for q in others
        if q.geom_type == "Polygon"
        and not q.is_empty
        and q.boundary is not None
        and q.boundary.buffer(0.2).covers(cut)
    ]
    if len(neighbors) != 1 or any(q.intersection(p).area > 0.001 for q in others):
        return
    q = neighbors[0]
    x, y, X, Y = p.bounds
    w, h = X - x, Y - y
    a, b = sorted((cut.coords[0], cut.coords[-1]))
    if name == "捺" and form == "入捺" and reason == "缺少同类样本":
        if not (
            exposure > 0.90
            and 0.55 < w / h < 0.95
            and 0.14 < cut.length / h < 0.3
            and 0.1 < (b[0] - a[0]) / cut.length < 0.35
            and b[1] < a[1]
            and q.centroid.x < a[0]
            and abs(q.bounds[1] - y) < 0.06 * h
        ):
            return
        # Stroke curves outward from the neck, widening towards the foot.
        sections = []
        for t in (0.8, 0.65, 0.5, 0.35, 0.2, 0.12):
            level = y + t * h
            s = p.intersection(LineString([(x - 1, level), (X + 1, level)]))
            if s.geom_type != "LineString" or not 0.035 < s.length / h < 0.20:
                return
            sections.append(s)
        if all(
            u.centroid.x < v.centroid.x and u.length < v.length * 1.05
            for u, v in pairwise(sections)
        ):
            return {"outward_sweep": [round(s.length, 2) for s in sections]}
    if (
        name == "点"
        and reason == "笔段或覆盖区无法可靠定位"
        and (
            0.62 < w / h < 1.13
            and 0.15 < cut.length / h < 0.45
            and a[0] - x < 1
            and Y - b[1] < 1
            and p.area > 0.94 * p.convex_hull.area
            and 0.55 < p.area / (w * h) < 0.87
            and exposure > 0.84
            and band(q, 1)
            and q.centroid.y > Y
            and q.centroid.x < x
        )
    ):
        return {"clipped_dot": round(cut.length, 2)}
    if name == "横撇" and reason == "笔段或覆盖区无法可靠定位":
        rail = band(p, 0)
        if not rail or not band(q, 1) or q.centroid.y >= y or abs(a[1] - b[1]) > 6:
            return
        lo, hi = rail
        width = hi - lo
        if not (
            0.8 * width < cut.length < 1.6 * width
            and 1.2 * width < lo - y < 2.5 * width
            and exposure > 0.94
        ):
            return
        pts = list(p.simplify(0.5).exterior.coords)[:-1]
        # Straight inner and outer banks must both end on the cut.
        for base in (a, b):
            if not any(
                dist(u, base) < 1 and v[0] > u[0] + width and lo - 10 < v[1] <= lo + 0.1
                for u, v in pairwise(pts + pts[:1])
                for u, v in ((u, v), (v, u))
            ):
                return
        return {"clipped_fold": round(cut.length, 2)}
    if name == "撇" and reason == "头部切面异常" and form == "长撇":
        if (
            abs(a[0] - b[0]) > 0.1
            or not band(q, 1)
            or abs(X - a[0]) > 1
            or abs(Y - max(a[1], b[1])) > 1
        ):
            return
        if not 0.25 < cut.length / h < 0.5 or exposure < 0.83:
            return
        widths = []
        for t in (0.12, 0.24, 0.36, 0.48, 0.60, 0.72, 0.84):
            u = x + w * t
            s = p.intersection(LineString([(u, y - 1), (u, Y + 1)]))
            if s.geom_type != "LineString" or not 10 < s.length < cut.length:
                return
            widths.append(s.length)
        if all(u < v for u, v in pairwise(widths)):
            return {"tapered_sweep": [round(s, 2) for s in widths]}


def crossed_terminal(row, p, ink, others):
    """Measure the visible banks around complete crossbars and attached caps."""
    from songti.cut.joins.crossings import continuous_at
    from songti.cut.joins.joint_seam import solid
    from songti.cut.joins.seam_review import intervals, through

    name = row["name"]
    reason = row["reason"]
    if name not in ("横折钩", "捺", "横折弯钩", "横钩", "横"):
        return
    x, y, X, Y = p.bounds
    cuts = intervals(p, ink)
    if not cuts or any(len(c.simplify(0.3).coords) > 2 and c.length > 6 for c in cuts):
        return
    crossings = [q for q in others if q.intersection(p).area > 1]
    if any(not solid(q) or not through(p, q) for q in crossings):
        return
    h = band(p, 0)
    if name == "捺" and reason == "局部差异" and row["whole"] <= row["limits"][0]:
        if len(crossings) != 1 or len(cuts) != 3 or exposed(p, ink) < 0.94:
            return
        cell = p.intersection(crossings[0]).buffer(0)
        if not solid(cell):
            return
        corners = list(cell.simplify(0.2).exterior.coords)[:-1]
        if len(corners) != 4 or not all(
            continuous_at(p.exterior, v) and continuous_at(crossings[0].exterior, v)
            for v in corners
        ):
            return
        if not any(c.bounds[1] == Y and c.bounds[3] == Y and 14 < c.length < 35 for c in cuts):
            return
        if cell.area > 1200 and cell.bounds[2] < x + 0.5 * (X - x) and X - x > Y - y:
            return {"crossing_corners": corners}
    if not h:
        return
    lo, hi = h
    if not 24 < hi - lo < 35:
        return
    if name == "横折弯钩" and reason == "整体差异" and row["features"][0] == "横折垂弯钩":
        if (
            crossings
            or 1 - sum(c.length for c in cuts) / p.length < 0.95
            or not (25 < Y - hi < 65 and 90 < lo - y < 180)
        ):
            return
        if not (
            len(cuts) <= 2
            and any(
                abs(c.bounds[0] - x) < 1 and abs(c.bounds[1] - lo) < 1 and abs(c.bounds[3] - hi) < 1
                for c in cuts
            )
        ):
            return
        u = band(p, 1)
        if not u or not 45 < u[1] - u[0] < 80 or X - u[1] < 70:
            return
        if not p.covers(box(u[0] + 2, y + 55, u[1] - 2, lo)):
            return
        if not p.covers(box(u[1] + 15, y + 4, X - 35, y + 40)):
            return
        if max(b for a, b in p.exterior.coords if a > u[1] + 50) > y + 70:
            return
        if len([v for v in p.exterior.coords if v[0] > X - 30]) < 4:
            return
        return {"short_return": [X - u[1], lo - y]}
    if (
        name == "横钩"
        and reason == "整体差异"
        and len(crossings) == 1
        and len(cuts) == 3
        and exposed(p, ink) > 0.82
    ):
        if not any(
            abs(c.bounds[0] - x) < 1 and abs(c.bounds[1] - lo) < 1 and abs(c.bounds[3] - hi) < 1
            for c in cuts
        ):
            return
        if not 25 < Y - hi < 65 or not 70 < lo - y < 145:
            return
        bar = p.intersection(box(x, lo, X, hi))
        if not solid(bar) or bar.area < 0.9 * (X - x) * (hi - lo):
            return
        widths = []
        for t in (0.2, 0.4, 0.6, 0.8):
            level = y + t * (lo - y)
            line = p.intersection(LineString([(x - 1, level), (X + 1, level)]))
            if (
                line.geom_type != "LineString"
                or not 10 < line.length < 95
                or line.centroid.x < x + 0.55 * (X - x)
            ):
                return
            widths.append(line.length)
        if all(a < b for a, b in pairwise(widths)):
            return {"hook_banks": widths}


def two_seats(row, p, ink, others):
    """Locate both cuts directly where the template cannot isolate either end."""
    from songti.cut.joins.joint_seam import solid
    from songti.cut.joins.seam_review import intervals

    form = row["features"][0]
    if (form, row["reason"]) not in {
        ("齐横", "双端覆盖笔身偏离"),
        ("常规撇折", "笔段或覆盖区无法可靠定位"),
    } or not solid(p):
        return
    cuts = sorted(intervals(p, ink), key=lambda c: c.centroid.x)
    if len(cuts) != 2 or exposed(p, ink) < 0.8:
        return
    owners = []
    for cut in cuts:
        if cut.length - cut.simplify(0.2).length > 0.01 or len(cut.simplify(0.2).coords) != 2:
            return
        owners.append(
            [
                j
                for j, q in enumerate(others)
                if q.buffer(0.2).covers(cut) and q.intersection(p).area < 0.001
            ]
        )
    if not all(owners) or set(owners[0]) & set(owners[1]):
        return
    head, tail = cuts
    x, y, X, Y = p.bounds
    if form == "齐横":
        h = band(p, 0)
        if not h:
            return
        lo, hi = h
        w = hi - lo
        if not (
            abs(y - lo) < 0.1
            and abs(head.bounds[0] - x) < 1
            and abs(head.bounds[1] - lo) < 1
            and abs(head.bounds[3] - hi) < 1
            and head.length < 1.25 * w
            and abs(tail.bounds[3] - Y) < 1
            and abs(tail.bounds[2] - X) < 1
            and X - x > 6 * w
        ):
            return
        # The descending edge of the cap is shared with a sweep. Restore
        # that verified seam only for the outer-edge test.
        roof = cap(p, ink.difference(others[owners[1][0]]), lo, hi)
        if roof and roof[1][0] - roof[0][0] > 4 * w:
            return {"profile": "双端贴合横", "width": w}
    else:
        if not (
            abs(head.bounds[1] - Y) < 0.2
            and abs(tail.bounds[2] - X) < 1
            and 60 < head.length < 135
            and 12 < tail.length < 45
            and 0.28 < (Y - y) / (X - x) < 0.58
        ):
            return
        # A continuous hooked corner leads into a narrowing, rising arm.
        bottom = min(p.exterior.coords, key=lambda u: u[1])
        if not (
            x < bottom[0] < x + 0.13 * (X - x)
            and x + 0.28 * (X - x) < head.centroid.x < x + 0.6 * (X - x)
        ):
            return
        # The banks can rise at different rates. Locate the inner elbow
        # below the overhanging sweep before measuring the return.
        elbow = max(
            (
                a
                for a, b in p.simplify(1).exterior.coords
                if y + 0.25 * (Y - y) < b < y + 0.65 * (Y - y) and bottom[0] < a < head.bounds[0]
            ),
            default=head.bounds[2],
        )
        sections = []
        for f in (0.1, 0.5, 0.95):
            u = elbow + f * (tail.bounds[0] - elbow)
            lines = p.intersection(LineString([(u, y - 1), (u, Y + 1)]))
            sections.append(
                min(lines.geoms, key=lambda a: a.centroid.y)
                if lines.geom_type == "MultiLineString"
                else lines
            )
        if (
            all(g.geom_type == "LineString" and not g.is_empty for g in sections)
            and all(
                a.length > b.length and a.bounds[1] < b.bounds[1] and a.bounds[3] < b.bounds[3]
                for a, b in pairwise(sections)
            )
            and 40 < sections[0].length < 75
            and 18 < sections[-1].length < 40
        ):
            return {"profile": "撇折渐收横段", "widths": [g.length for g in sections]}


def seated_hook(row, p, ink, others):
    """An isolated composite hook can have its only cut across the opening arm."""
    from songti.cut.joins.seam_review import intervals

    if row["name"] != "横撇弯钩" or row.get("location_error") != "cannot isolate covered end":
        return
    h = band(p, 0)
    if not h or exposed(p, ink) < 0.97:
        return
    lo, hi = h
    x, y, X, Y = p.bounds
    cuts = intervals(p, ink)
    if len(cuts) != 1 or not (
        24 < hi - lo < 35
        and x + 0.2 > cuts[0].bounds[0]
        and abs(cuts[0].bounds[3] - hi) < 0.3
        and abs(cuts[0].bounds[1] - lo) < 0.3
        and 1 < (Y - hi) / (hi - lo) < 2.3
    ):
        return
    if not any(q.touches(p) and q.boundary.buffer(0.3).covers(cuts[0]) for q in others):
        return
    # Two distinct changes of direction below the roof. Require a narrow
    # falling arm, an outward bow, then a broadening return into the hook.
    runs = [
        p.intersection(LineString([(x - 1, u), (X + 1, u)]))
        for u in (lo - (lo - y) * f for f in (0.1, 0.35, 0.55, 0.8))
    ]
    if (
        all(t.geom_type == "LineString" and 20 < t.length < 85 for t in runs)
        and runs[0].centroid.x > runs[1].centroid.x + 20
        and runs[2].centroid.x > runs[1].centroid.x + 20
        and runs[3].centroid.x > runs[2].centroid.x + 20
        and runs[3].length > runs[1].length
    ):
        return {"profile": "单侧贴合横撇弯钩", "widths": [t.length for t in runs]}


def rising_bar(row, p, ink, others):
    """An inclined straight shaft with an intact cap, interrupted by a crossing."""
    if (
        row["name"] != "横"
        or row["reason"] != "整体差异"
        or row["features"][2:] != ["有", "无", "无"]
    ):
        return
    from songti.cut.joins.seam_review import through

    if any(q.intersects(p) and not through(p, q) for q in others):
        return
    x, _y, X, Y = p.bounds
    if X - x < 400:
        return
    pts = list(p.simplify(1.2).exterior.coords)
    edges = [sorted((a, b)) for a, b in pairwise(pts) if abs(a[0] - b[0]) > 0.65 * (X - x)]
    if len(edges) != 2:
        return
    (a, b), (c, d) = sorted(edges, key=lambda segment: segment[0][1])
    m, n = [(v[1] - u[1]) / (v[0] - u[0]) for u, v in edges]
    w = c[1] - a[1] + m * (a[0] - c[0])
    if not (
        0.05 < m < 0.16
        and abs(m - n) < 0.01
        and 25 < w < 35
        and max(a[0], c[0]) - x < w
        and b[0] - d[0] > 2 * w
        and 1.2 * w < Y - d[1] < 2.6 * w
    ):
        return
    peak = max(pts, key=lambda u: u[1])
    if (
        d[0] < peak[0] < b[0]
        and ink.boundary.buffer(1.2).covers(LineString([d, peak]))
        and 0 < X - b[0] < 1.5 * w
    ):
        return {"profile": "等宽上倾横身", "slope": m, "width": w}
