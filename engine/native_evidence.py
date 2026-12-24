"""Independent measurements on native edges for short arms and rare forms."""

from itertools import pairwise
from math import hypot

from shapely.geometry import LineString, box
from shapely.ops import linemerge

from engine.corner_profile import exposed
from engine.width_transition import band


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
    strip = box(left + .05*width, bottom - width, right - .05*width, bottom + .55*width)
    arc = part.boundary.intersection(strip)
    if arc.geom_type == "MultiLineString":  # SVG start point inside the foot
        arc = linemerge(arc)
    if arc.geom_type != "LineString" or arc.is_empty or arc.length < .89*width:
        return False
    if not ink.boundary.buffer(.5).covers(arc):
        return False
    chord = LineString([arc.coords[0], arc.coords[-1]])
    return arc.hausdorff_distance(chord) > .02*width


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
    if not any(
        q.boundary.buffer(0.1).covers(seam) for q in others if q.boundary is not None
    ):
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
    l, r = xs
    w = r - l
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
            hs[2][2] <= vs[1][0] + w < hs[0][2]
            and vs[0][1] > vs[2][1]
            and vs[0][2] > vs[2][2]
        ):
            return
    else:
        if not (
            45 < w < 90
            and 1.25 * w < X - r < 4.5 * w
            and 2 * w < Y - y < 12 * w
            and l - x < 0.85 * w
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
        if not part.buffer(0.1).covers(box(l, a[1] + 1, r, Y - 0.8 * w)):
            return
        if not all(
            abs(q[0] - l) < 1 or abs(q[0] - r) < 1
            for q in pts
            if max(b[1], d[1]) + 1 < q[1] < Y - w
        ):
            return
    return {"exposed": round(fraction, 4), "shaft": round(w, 2)}


def joined_rails(name, reason, part, ink, others):
    """Measure complete runs when contacts obscure the usual landmarks."""
    from engine.seam_review import intervals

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
        or not any(
            p.boundary.buffer(0.4).covers(q) for p in others if p.boundary is not None
        )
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
            part.intersection(
                LineString([(x - 1, y + t * (Y - y)), (X + 1, y + t * (Y - y))])
            )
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
    clipped = any(
        q.bounds[1] < lo and q.bounds[3] > hi and abs(q.bounds[2] - b) < 1
        for q in seams
    )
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


def crossing_profile(row, part, ink, others):
    """Validate a sweep by tracing its two banks through a crossing."""
    from engine.seam_review import intervals, through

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
            through(part, p) and p.intersection(box(start, lo, end, hi)).area > 1000
            for p in others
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
    elif not (
        45 < min(widths) and max(widths) < 110 and max(widths) < 1.7 * min(widths)
    ):
        return
    slopes = [(b.centroid.x - a.centroid.x) * 10 / (Y - y) for a, b in pairwise(cuts)]
    if (
        min(slopes) > 0.2
        and max(slopes) < 3
        and all(abs(a - b) < 0.7 for a, b in pairwise(slopes))
    ):
        return {"profile": "交叉撇身双缘", "widths": widths}


def clipped_cap(part, ink, others):
    """Measure the short rail before a triangular serif clipped by a stem."""
    from engine.seam_review import intervals

    x, y, X, Y = part.bounds
    cuts = sorted(intervals(part, ink), key=lambda q: q.bounds[0])
    if len(cuts) != 2:
        return
    for q, side in zip(cuts, [x, X]):
        if (
            q.bounds[0] != side
            or q.bounds[2] != side
            or not any(
                s.boundary.buffer(0.2).covers(q)
                for s in others
                if s.boundary is not None
            )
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
        if (
            not 0.5 < (top[0] - u) / (Y - h) < 1.2
            or not 0.6 < (X - top[0]) / (Y - upper[1]) < 1.6
        ):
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
    from engine.seam_review import intervals

    x, y, X, Y = g.bounds
    pts = list(g.simplify(0.05).exterior.coords)
    foot = sorted({u for u, v in pts if v == y})
    if len(foot) != 2 or not 45 < foot[1] - foot[0] < 85:
        return
    w = foot[1] - foot[0]
    joins = intervals(g, ink)
    if not any(
        e.bounds[1] == e.bounds[3] == y and abs(e.length - w) < 1 for e in joins
    ):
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
    if any(
        e.geom_type != "LineString" or e.is_empty or abs(e.length - w) > 2
        for e in sections
    ):
        return
    slope = (sections[-1].bounds[0] - foot[0]) / span
    if not 0.025 < slope < 0.3 or any(
        abs(e.bounds[0] - foot[0] - span * j * slope / 10) > 1
        for j, e in enumerate(sections, 1)
    ):
        return
    return {"profile": "平接倾折", "slope": slope, "stem": w, "bar": height}


def seated_serif(part, ink, others):
    """Measure a raised cap ending against the next stem, using actual rail height."""
    from engine.seam_review import intervals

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
        q
        for q in pts
        if 0.4 * w < peak[0] - q[0] < 1.45 * w and hi - 0.1 <= q[1] < hi + 0.32 * w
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
    extra = p.difference(
        box(a, hi, b, Y).union(box(c, y, d, lo)).union(box(a, lo, d, hi))
    )
    allowed = (
        box(a, Y - 65, b + 50, Y)
        .union(box(a - 55, lo - 55, b + 15, hi + 20))
        .union(box(c - 15, lo - 20, d + 55, hi + 55))
    )
    if extra.difference(allowed).area < 0.001:
        return {"profile": "双竖折段", "left": b - a, "right": d - c, "bar": hi - lo}


def native_terminal(row, p, ink, others):
    """A single contact. Verify the two banks on each side of the shared cut."""
    from math import dist

    from engine.seam_review import intervals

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
                q.touches(p)
                and q.buffer(0.2).covers(cut)
                and q.bounds[3] > Y
                and q.bounds[1] < y
                for q in others
            )
        ):
            return {"profile": "撇首衬线贴竖边", "contact": cut.length}
    if name == "竖折" and form == "倾竖折" and reason == "竖段倾角异常":
        from engine.seam_review import through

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
            any(abs(c.bounds[1] - y) < 0.1 and abs(c.bounds[3] - y) < 0.1 for c in cuts)
            for y in h
        ):
            return
        levels = []
        for t in (0.3, 0.4, 0.5, 0.65, 0.8):
            y = hi + t * (p.bounds[3] - hi)
            line = p.intersection(
                LineString([(p.bounds[0] - 1, y), (p.bounds[2] + 1, y)])
            )
            if line.geom_type != "LineString" or not 1.5 * (
                hi - lo
            ) < line.length < 2.4 * (hi - lo):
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
            and any(
                q.bounds[1] == Y and q.buffer(0.2).covers(start)
                for q in others
                if q.area
            )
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
    from engine.crossings import continuous_at
    from engine.joint_seam import solid
    from engine.seam_review import intervals, through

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
        if not any(
            c.bounds[1] == Y and c.bounds[3] == Y and 14 < c.length < 35 for c in cuts
        ):
            return
        if cell.area > 1200 and cell.bounds[2] < x + 0.5 * (X - x) and X - x > Y - y:
            return {"crossing_corners": corners}
    if not h:
        return
    lo, hi = h
    if not 24 < hi - lo < 35:
        return
    if (
        name == "横折弯钩"
        and reason == "整体差异"
        and row["features"][0] == "横折垂弯钩"
    ):
        if (
            crossings
            or 1 - sum(c.length for c in cuts) / p.length < 0.95
            or not (25 < Y - hi < 65 and 90 < lo - y < 180)
        ):
            return
        if not (
            len(cuts) <= 2
            and any(
                abs(c.bounds[0] - x) < 1
                and abs(c.bounds[1] - lo) < 1
                and abs(c.bounds[3] - hi) < 1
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
            abs(c.bounds[0] - x) < 1
            and abs(c.bounds[1] - lo) < 1
            and abs(c.bounds[3] - hi) < 1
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
    from engine.joint_seam import solid
    from engine.seam_review import intervals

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
        if (
            cut.length - cut.simplify(0.2).length > 0.01
            or len(cut.simplify(0.2).coords) != 2
        ):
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
                if y + 0.25 * (Y - y) < b < y + 0.65 * (Y - y)
                and bottom[0] < a < head.bounds[0]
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
                a.length > b.length
                and a.bounds[1] < b.bounds[1]
                and a.bounds[3] < b.bounds[3]
                for a, b in pairwise(sections)
            )
            and 40 < sections[0].length < 75
            and 18 < sections[-1].length < 40
        ):
            return {"profile": "撇折渐收横段", "widths": [g.length for g in sections]}


def folded_contact(row, p, ink, others):
    """Verify the visible straight banks around a covered fold or crossed sweep."""
    from engine.seam_review import intervals, through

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
        if (
            not v
            or not 1.7 < (v[1] - v[0]) / (hi - lo) < 2.5
            or not 0 < Y - hi < hi - lo
        ):
            return
        a, b = v
        if not p.covers(box(x + hi - lo, lo, a, hi)) or not p.covers(
            box(a, y + hi - lo, b, lo)
        ):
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
                    q.boundary.buffer(0.2).covers(c) and q.bounds[3] > Y
                    for q in others
                    if q.area
                )
            ):
                return {"profile": "折峰被斜缘覆盖", "contact": c.length}


def seated_hook(row, p, ink, others):
    """An isolated composite hook can have its only cut across the opening arm."""
    from engine.seam_review import intervals

    if (
        row["name"] != "横撇弯钩"
        or row.get("location_error") != "cannot isolate covered end"
    ):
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
    from engine.seam_review import through

    if any(q.intersects(p) and not through(p, q) for q in others):
        return
    x, _y, X, Y = p.bounds
    if X - x < 400:
        return
    pts = list(p.simplify(1.2).exterior.coords)
    edges = [
        sorted((a, b)) for a, b in pairwise(pts) if abs(a[0] - b[0]) > 0.65 * (X - x)
    ]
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
