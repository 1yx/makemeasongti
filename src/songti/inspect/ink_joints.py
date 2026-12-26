"""Additional witnesses for strongly supported junctions in the original ink.

All distances are in the 100px display frame. A partial overlap by itself,
a small area, a clean union or a label supplied by the cutter is insufficient.
"""

import math

from shapely.geometry import LineString, Point, box

from songti.inspect.independent import SCALE as PX


def vector(line, t, step):
    a = line.interpolate(max(0, min(t, line.length)))
    b = line.interpolate(max(0, min(t + step / PX, line.length)))
    return (b.x - a.x) * PX, (b.y - a.y) * PX


def cross_section(p, x, y, vertical=False):
    """Width of one isolated run, not the bounding box of several runs."""
    off = 12 / PX
    path = (
        LineString([(x - off, y), (x + off, y)])
        if vertical
        else LineString([(x, y - off), (x, y + off)])
    )
    piece = path.intersection(p)
    if piece.geom_type == "MultiLineString":
        here = Point(x, y)
        hits = [r for r in piece.geoms if r.distance(here) < 0.01]
        if len(hits) != 1:
            return
        piece = hits[0]
    if piece.geom_type != "LineString" or piece.is_empty:
        return
    left, bottom, right, top = piece.bounds
    return (left, right) if vertical else (bottom, top)


def shaft_cap(e, polys, paths, ink):
    """A long exposed upright whose head meets a left-descending stroke.

    Between adjacent *vertices* a line may coincide for almost its whole
    length with the original contour. Establish both flanks from the
    original ink well beyond the cap and inspect the inclined pen locally
    above them. A buried spur on either flank fails this proof.
    """
    i = e["affected"] - 1
    poly, line = polys[i], paths[i]
    apex = Point(e["geometry"]["at"])
    x, y = line.coords[0]
    if (
        (y - line.coords[-1][1]) * PX < 14
        or line.bounds[2] - line.bounds[0] > 0.03 * line.length
        or not -0.3 <= (y - apex.y) * PX <= 5
        or abs(apex.x - x) * PX > 5.5
    ):
        return
    axis = Point(x, y)
    zone = box(x - 8 / PX, y - 6 / PX, x + 8 / PX, y + 8 / PX)
    bands = []
    for dist in (8, 10, 12):
        ly = y - dist / PX
        rail = cross_section(poly, x, ly, True)
        original = cross_section(ink, x, ly, True)
        if (
            not rail
            or not original
            or not (rail[0] < x < rail[1])
            or max(abs(a - b) for a, b in zip(rail, original)) * PX > 0.08
        ):
            return
        bands.append(rail)
    if (
        any((max(values) - min(values)) * PX > 0.15 for values in zip(*bands))
        or not 2 < (bands[0][1] - bands[0][0]) * PX < 10
    ):
        return
    # Sample against the entire original boundary, including interior
    # portions of long edges, independent of where the vertices were saved.
    support = poly.boundary.intersection(ink.boundary.buffer(0.18)).length / poly.length
    if support < 0.75:
        return
    for j, (nbr, trace) in enumerate(zip(polys, paths)):
        if j == i or nbr.distance(apex) * PX > 0.25 or trace.distance(axis) * PX > 4:
            continue
        at = trace.project(axis)
        if min(at, trace.length - at) * PX < 5:
            continue
        dx, dy = vector(trace, at - 4 / PX, 8)
        if dx >= -3 or dy >= -3 or math.hypot(dx, dy) < 7.5:
            continue
        overlap = poly.intersection(nbr).intersection(zone).area * PX**2
        if overlap >= 1:
            continue
        shared = poly.boundary.intersection(nbr.boundary.buffer(0.2)).intersection(zone)
        if shared.length * PX < 2:
            continue
        return dict(
            kind="斜笔下的竖首与原墨直边",
            strokes=[i + 1, j + 1],
            external_fraction=round(support, 4),
            width_px=round((bands[0][1] - bands[0][0]) * PX, 2),
            contact_px=round(shared.length * PX, 2),
            overlap_px2=round(overlap, 3),
            tangent_px=[round(dx, 2), round(dy, 2)],
        )


def inside_elbow(e, polys, paths, ink):
    """A stem terminates on the level leading edge of an outward corner.

    Verify the rail before the bend and its new descending side, then
    require uninterrupted contact and an exposed rising crest on the
    opposite side of the turn. A branch into the rail has no such proof.
    """
    if len(e["strokes"]) != 2:
        return
    i = e["affected"] - 1
    j = next(n - 1 for n in e["strokes"] if n - 1 != i)
    rail, stem = paths[i], paths[j]
    a, b = polys[i], polys[j]
    p = Point(e["geometry"]["at"])
    foot = Point(stem.coords[-1])
    t = rail.project(p)
    if min(t, rail.length - t) * PX < 12 or p.distance(foot) * PX > 5:
        return
    left = rail.interpolate(t - 9 / PX)
    mid = rail.interpolate(t)
    end = rail.interpolate(t + 12 / PX)
    if (
        (mid.x - left.x) * PX < 8.8
        or abs(left.y - mid.y) * PX > 0.3
        or (mid.y - end.y) * PX < 4
        or not 1.5 < (end.x - mid.x) * PX < 8
    ):
        return
    dx, dy = vector(stem, stem.length, -7)
    if dy < 6 or abs(dx) > 2 or a.intersection(b).area * PX**2 > 0.3:
        return
    bounds = cross_section(a, left.x, left.y)
    if not bounds:
        return
    lower, upper = bounds
    width = (upper - lower) * PX
    if not 1 < width < 5 or abs(upper - p.y) * PX > 0.35 or abs(upper - foot.y) * PX > 1:
        return
    # A continued, level bottom directly touching paper underneath the
    # corner rules out a hidden cut through the brush body.
    strip = LineString([(left.x, lower), (mid.x, lower)])
    if not ink.boundary.buffer(0.35).covers(strip) or not a.boundary.buffer(0.35).covers(strip):
        return
    joint = a.boundary.intersection(b.boundary.buffer(0.3)).intersection(p.buffer(8 / PX))
    if joint.is_empty or joint.length * PX < 2.5 or (joint.bounds[1] - upper) * PX < -0.35:
        return
    # The open right flank at least two pixels above the bar must
    # return to the paper there, at the same crest seen in this stroke.
    right = box(p.x + 1 / PX, upper + 2 / PX, p.x + 9 / PX, upper + 10 / PX)
    visible = a.boundary.intersection(right).intersection(ink.boundary.buffer(0.25))
    if visible.length * PX < 2:
        return
    return dict(
        kind="竖段落在折肩上沿",
        strokes=[i + 1, j + 1],
        height_px=round(width, 3),
        visible_crest_px=round(visible.length * PX, 3),
        contact_px=round(joint.length * PX, 3),
    )


def roof_crossings(polys, paths, ink):
    """A diagonal sweep passes through both halves of an intact top corner.

    Require two separate straight axes, a full-width upright, and continuous
    original ink along the incoming and outgoing parts of the oblique pen.
    A diagonal that stops at the join or is doubled back does not qualify.
    """
    for h, rail in enumerate(paths):
        x, y = rail.coords[0]
        start = Point(x, y)
        dx, dy = vector(rail, 0, 10)
        if dx < 9.7 or abs(dy) > 0.4:
            continue
        for v, wall in enumerate(paths):
            if (
                v == h
                or polys[v].distance(polys[h]) * PX > 0.1
                or start.distance(Point(wall.coords[0])) * PX > 6
            ):
                continue
            vx, vy = wall.coords[0]
            du, dv = vector(wall, 0, 10)
            if abs(du) > 0.4 or dv > -9.7 or not (1 < (x - vx) * PX < 5 and 1 < (vy - y) * PX < 5):
                continue
            seam = polys[v].boundary.intersection(polys[h].boundary.buffer(0.25))
            if seam.length * PX < 1.5 or polys[v].intersection(polys[h]).area * PX**2 > 0.25:
                continue
            sections = [cross_section(polys[v], vx, vy - n / PX, True) for n in (6, 8, 9)]
            if (
                not all(sections)
                or any((max(t) - min(t)) * PX > 0.1 for t in zip(*sections))
                or not 2 < (sections[0][1] - sections[0][0]) * PX < 10
            ):
                continue
            check = [cross_section(polys[h], x + n / PX, y) for n in (7, 9, 11)]
            if (
                not all(check)
                or any((max(t) - min(t)) * PX > 0.15 for t in zip(*check))
                or not 1 < (check[0][1] - check[0][0]) * PX < 5
            ):
                continue
            for s, slant in enumerate(paths):
                if s in (v, h) or slant.distance(start) * PX > 1.1:
                    continue
                t = slant.project(start)
                if (
                    min(t, slant.length - t) * PX < 16
                    or polys[s].intersection(polys[v]).area * PX**2 < 1
                    or polys[s].intersection(polys[h]).area * PX**2 < 1
                ):
                    continue
                pts = [slant.interpolate(t + n / PX) for n in (-16, -8, 0, 8, 16)]
                runs = [((b.x - a.x) * PX, (b.y - a.y) * PX) for a, b in zip(pts, pts[1:])]
                if not all(dx < -5 and dy < -0.45 for dx, dy in runs):
                    continue
                if not (
                    pts[-1].x < vx - 7 / PX and pts[0].y > y + 1.5 / PX and pts[-1].y < y - 1.5 / PX
                ):
                    continue
                if any(not ink.covers(p) or not polys[s].covers(p) for p in pts):
                    continue
                # Detect a common run: one point is a crossing, but a
                # shared segment between the two trajectories is not.
                meet = slant.intersection(rail)
                if not meet.is_empty and meet.geom_type != "Point":
                    continue
                yield dict(
                    kind="连续斜笔穿过横竖交角",
                    strokes=[s + 1, v + 1, h + 1],
                    separation_px=round(slant.distance(start) * PX, 2),
                    components_px=[[round(a, 2), round(b, 2)] for a, b in runs],
                    upright_px=round((sections[0][1] - sections[0][0]) * PX, 2),
                    rail_px=round((check[0][1] - check[0][0]) * PX, 2),
                )


def joined_roof(alert, events, paths):
    """Require the same specific pens and the same part of the corner."""
    for event in events:
        slant, wall, rail = event["strokes"]
        start = Point(paths[rail - 1].coords[0])
        pair = set(alert["strokes"])
        kind = alert["kind"]
        if kind == "原字内部笔缘转折":
            if (
                pair == {wall, rail}
                and alert["affected"] == wall
                and Point(alert["geometry"]["at"]).distance(start) * PX < 3
            ):
                return event
        elif pair == {slant, rail}:
            if kind == "重叠区两笔未相交" and Point(alert["at"]).distance(start) * PX < 10:
                return event
            if kind == "中线共走":
                crossing = paths[slant - 1].intersection(paths[rail - 1])
                if (
                    not crossing.is_empty
                    and crossing.geom_type == "Point"
                    and crossing.distance(start) * PX < 8
                ):
                    return dict(event, crossing=list(crossing.coords[0]))


def held_tip(e, polys, paths, ink):
    """A descending nib starts against the flat underside of a terminal."""
    i = e["affected"] - 1
    a, line = polys[i], paths[i]
    x, y = line.coords[0]
    tip = Point(e["geometry"]["at"])
    dx, dy = vector(line, 0, 9)
    if abs(dx) > 3.5 or dy > -8 or line.length * PX < 12 or tip.distance(Point(x, y)) * PX > 6:
        return
    for j in e["strokes"]:
        if j == i + 1:
            continue
        rail = paths[j - 1]
        b = polys[j - 1]
        tx, ty = rail.coords[-1]
        ax, ay = vector(rail, rail.length, -10)
        if (
            ax > -9.7
            or abs(ay) > 0.3
            or not 1 < (tx - x) * PX < 8
            or not 1 < (ty - y) * PX < 4
            or b.intersection(a).area * PX**2 > 0.2
        ):
            continue
        bounds = cross_section(b, tx - 10 / PX, ty)
        if not bounds or abs(bounds[0] - y) * PX > 0.65:
            continue
        # The lower edge of the rail has to carry the whole nib. A lone
        # corner or a side branch that ends at the same dot cannot qualify.
        face = a.boundary.intersection(b.boundary.buffer(0.3))
        if (
            face.is_empty
            or (face.bounds[2] - face.bounds[0]) * PX < 4.5
            or (face.bounds[3] - face.bounds[1]) * PX > 0.55
            or abs(face.bounds[1] - bounds[0]) * PX > 0.55
        ):
            continue
        shoulders = []
        for n in (2, 4, 6):
            p = line.interpolate(n / PX)
            section = cross_section(a, p.x, p.y, True)
            ext = cross_section(ink, p.x, p.y, True)
            if not section or not ext or max(abs(q - r) for q, r in zip(section, ext)) * PX > 0.15:
                break
            shoulders.append((section[1] - section[0]) * PX)
        if len(shoulders) == 3 and max(shoulders) - min(shoulders) < 0.75:
            return dict(
                kind="横收下沿承接下行笔头",
                strokes=[i + 1, j],
                width_px=[round(s, 3) for s in shoulders],
                contact_px=round(face.length * PX, 3),
            )


def serif_dot(e, polys, paths, ink):
    """The oblique seam continues the actual shoulder of a horizontal.

    The entire dot must remain above the level of the main horizontal.
    A dot with a tail reaching down to the rail would take away the
    corner and is not a supported shoulder.
    """
    i, j = [n - 1 for n in e["strokes"]]
    a, b = polys[i], polys[j]
    u, v = paths[i], paths[j]
    terminal = Point(u.coords[-1])
    if u.length * PX < 16 or v.length * PX > 22 or b.area / b.convex_hull.area < 0.8:
        return
    dx, dy = vector(u, u.length, -14)
    if dx > -13.5 or abs(dy) > 0.5:
        return
    center = u.interpolate(u.length - 15 / PX)
    band = cross_section(a, center.x, center.y)
    if not band or (b.bounds[1] - band[1]) * PX < 0.5 or a.intersection(b).area * PX**2 > 0.1:
        return
    seam = LineString(e["seam"])
    tip = max(seam.coords, key=lambda pt: pt[1])
    peak = a.intersection(
        box(terminal.x - 14 / PX, band[1] + 0.1, terminal.x + 2 / PX, band[1] + 12 / PX)
    )
    if peak.is_empty or abs(peak.bounds[3] - tip[1]) * PX > 0.2:
        return
    if (
        ink.boundary.distance(Point(tip)) * PX > 0.12
        or not 3 < (tip[1] - band[1]) * PX < 9
        or tip[0] >= terminal.x
    ):
        return
    return dict(
        kind="点收在原墨横画肩峰上方",
        strokes=e["strokes"],
        dot_clearance_px=round((b.bounds[1] - band[1]) * PX, 3),
        shoulder_px=round((tip[1] - band[1]) * PX, 3),
    )
