"""Check continuity at a corner cut along a neighbouring stroke.

At a three-way junction a sudden change of boundary can be a defect
or the exact edge of a separate stroke. Verify the neighbouring edges,
the exposed runs and the separation of paths downstream of that join.
"""

from shapely.geometry import LineString, Point

from songti.inspect.cross_heads import widths
from songti.inspect.ink_joints import PX, cross_section, vector


def visible(part, ink):
    return part.boundary.intersection(ink.boundary.buffer(0.25)).length / part.length


def paired_edge(part, neighbour, apex):
    if part.intersection(neighbour).area * PX**2 > 0.08:
        return
    join = part.boundary.intersection(neighbour.boundary.buffer(0.25))
    if join.is_empty or join.length * PX < 1.5 or join.distance(apex) * PX > 0.14:
        return
    x, y, w, h = join.bounds
    return ((w - x) * PX, (h - y) * PX, join.length * PX)


def clear_body(p, line, ink, offsets, vertical):
    cross = widths(p, line, ink, 0, offsets, vertical)
    if not cross:
        return
    span = [v for v, _ in cross]
    if (
        not all(all(opened) for v, opened in cross)
        or max(span) - min(span) > 0.45
        or not 1.6 < min(span) <= max(span) < 9
    ):
        return
    return [round(v, 2) for v in span]


def right_corner(alert, parts, lines, ink):
    """A straight right-going rail begins at the right edge of an upright.

    A projecting wedge is supported only at its meeting with the upper
    edge of the rail. The upper slant must be exposed on the original or
    meet a second, independently visible diagonal.
    """
    i = alert["affected"] - 1
    apex = Point(alert["geometry"]["at"])
    p, u = parts[i], lines[i]
    x, y = u.coords[0]
    if not (1.5 < (apex.x - x) * PX < 5.5 and abs(apex.y - y) * PX <= 3.5 and u.length * PX > 13):
        return
    a, b = vector(u, 0, 12)
    if abs(a) > 0.4 or b > -11.8:
        return
    # A frame may have more horizontal bars just above or below the
    # exposed stretch. Look for three consecutive open cuts and verify
    # that the full shaft keeps that same width also under those bars.
    shaft = widths(p, u, ink, 0, range(5, 12), True)
    if not shaft:
        return
    body = [round(v, 2) for v, openings in shaft]
    if not (3.5 < min(body) and max(body) < 9 and max(body) - min(body) < 0.45):
        return
    if not any(
        all(all(openings) for v, openings in shaft[t : t + 3]) for t in range(len(shaft) - 2)
    ):
        return
    for j, (q, v) in enumerate(zip(parts, lines)):
        if j == i or v.length * PX < 5 or Point(v.coords[0]).distance(apex) * PX > 2:
            continue
        dx, dy = vector(v, 0, 5)
        if dx < 4.9 or abs(dy) > 0.4 or v.distance(u) * PX < 1.6:
            continue
        join = paired_edge(p, q, apex)
        if not join or join[0] > 1.6 or not 1.6 < join[1] < 4:
            continue
        rail = clear_body(q, v, ink, [1.8, 2.7, 3.6], False)
        if not rail or max(rail) > 4 or visible(q, ink) < 0.58:
            continue
        note = dict(
            strokes=[i + 1, j + 1], body_px=body, bar_px=rail, seam_px=[round(n, 2) for n in join]
        )
        if apex.y < y:
            # The entire upper slant in front of the projecting tip is
            # on the raw font. A spur under the neighbouring rail is not.
            if visible(p, ink) < 0.88:
                continue
            top = Point(x, y)
            if ink.boundary.distance(top) * PX > 0.35 or p.boundary.distance(top) * PX > 0.35:
                continue
            # A sloping head may not form a hidden barb past the wall.
            # Inspect the whole tip rather than just the flagged vertex.
            from shapely.geometry import box

            shaft_side = cross_section(p, x, y - 7 / PX, True)
            cap = p.intersection(box(x - 6 / PX, y - 5 / PX, x + 8 / PX, y + 6 / PX))
            if not shaft_side or cap.is_empty or (cap.bounds[2] - shaft_side[1]) * PX > 0.15:
                continue
            return dict(note, kind="露出原墨的竖头与横画上沿同接")
        for h, (r, w) in enumerate(zip(parts, lines)):
            if h in (i, j) or visible(r, ink) < 0.65 or visible(p, ink) < 0.60:
                continue
            together = paired_edge(p, r, apex)
            if not together or min(together[:2]) < 3.4 or not 5 < together[2] < 10:
                continue
            t = w.project(apex)
            if min(t, w.length - t) * PX < 4.8 or w.intersects(u):
                continue
            vx, vy = vector(w, t, 5)
            if vx > -2.5 or vy > -2.3:
                continue
            gaps = []
            # Both paths need time to emerge beyond the full wedge.
            # Measure the opening at successive distances from the apex.
            for d in range(6, 15, 2):
                if min(w.length - t, u.length) * PX < d:
                    break
                aa = w.interpolate(t + d / PX)
                bb = u.interpolate(d / PX)
                if not p.covers(bb) or not r.covers(aa):
                    break
                gaps.append(LineString([aa, bb]).difference(ink).length * PX)
            if (
                len(gaps) < 4
                or gaps[-1] < 2
                or not any(y > x + 0.6 and z > y + 0.6 for x, y, z in zip(gaps, gaps[1:], gaps[2:]))
            ):
                continue
            return dict(
                note,
                kind="撇下竖头与横端各自露出",
                diagonal=h + 1,
                open_gap_px=[round(d, 2) for d in gaps],
                other_seam_px=[round(x, 2) for x in together],
            )


def parted_heads(alert, parts, lines, ink):
    """An upright and a sweep split at the underside of a third stroke."""
    i = alert["affected"] - 1
    apex = Point(alert["geometry"]["at"])
    if Point(lines[i].coords[0]).distance(apex) * PX > 5:
        return
    near = [j for j, p in enumerate(parts) if j != i and p.distance(apex) * PX < 0.15]
    for h in near:
        rail = lines[h]
        t = rail.project(apex)
        if min(t, rail.length - t) * PX < 5:
            continue
        dx, dy = vector(rail, t - 5 / PX, 10)
        if dx < 9.7 or abs(dy) > 0.6:
            continue
        c = rail.interpolate(t)
        span = cross_section(parts[h], c.x, c.y)
        if not span or abs(span[0] - apex.y) * PX > 0.45 or not 1.5 < (span[1] - span[0]) * PX < 4:
            continue
        seat = paired_edge(parts[i], parts[h], apex)
        if not seat or seat[0] < 2.6 or seat[1] > 0.55:
            continue
        for j in near:
            if j == h:
                continue
            p, q = parts[i], parts[j]
            a, b = lines[i], lines[j]
            seam = paired_edge(p, q, apex)
            if not seam or seam[0] > 2.2 or not 1.5 < seam[1] < 11:
                continue
            if min(visible(p, ink), visible(q, ink)) < 0.72:
                continue
            left, right = sorted(
                (i, j), key=lambda s: lines[s].interpolate(lines[s].project(apex) + 6 / PX).x
            )
            sweep, stem = lines[left], lines[right]
            t1, t2 = sweep.project(apex), stem.project(apex)
            if min(sweep.length - t1, stem.length - t2) * PX < 15 or a.intersects(b):
                continue
            xx, yy = vector(stem, t2, 10)
            uu, vv = vector(sweep, t1, 10)
            if abs(xx) > 0.55 or yy > -9.8 or uu > -1.65 or vv > -3:
                continue
            # Each path must emerge on its own side of actual white paper,
            # and keep moving away from the other one past the joint.
            distances = []
            breaks = []
            for d in (2, 6, 10, 14):
                one = sweep.interpolate(t1 + d / PX)
                two = stem.interpolate(t2 + d / PX)
                if not parts[left].contains(one) or not parts[right].contains(two):
                    break
                distances.append((two.x - one.x) * PX)
                breaks.append(LineString([one, two]).difference(ink).length * PX)
            if (
                len(breaks) != 4
                or breaks[-1] < 0.7
                or breaks[-1] < breaks[-2]
                or distances[0] < 1
                or distances[-1] < 6
                or any(x >= y for x, y in zip(distances, distances[1:]))
            ):
                continue
            return dict(
                kind="横下分开的两支与原字白隙",
                strokes=[i + 1, j + 1, h + 1],
                bar_width_px=round((span[1] - span[0]) * PX, 2),
                top_px=round(seat[0], 2),
                paired_px=round(seam[2], 2),
                separation_px=[round(d, 2) for d in distances],
                visible_gap_px=[round(d, 2) for d in breaks],
            )


def serif_and_stem(alert, parts, lines, ink):
    """The foot of a triangular serif is behind a real vertical stroke.

    Look for both exposed sides of a single peak, straight ink before it
    and the full-width upright on either side of a true crossing. A bump
    hidden in the overlap, or a peak that cuts the stem, cannot qualify.
    """
    i = alert["affected"] - 1
    apex = Point(alert["geometry"]["at"])
    p, a = parts[i], lines[i]
    t = a.project(apex)
    if min(t, a.length - t) * PX < 8.5 or a.interpolate(t).y >= apex.y:
        return
    dx, dy = vector(a, t - 8 / PX, 16)
    if dx < 15.6 or abs(dy) > 2.6:
        return
    sample = widths(p, a, ink, t, [-8, -6, -4, -2, 0, 1, 2, 3, 4, 5, 6, 7, 8])
    if not sample or not all(all(o) for x, o in sample[:2] + sample[6:]):
        return
    rail = [v for v, _ in sample[:5]]
    point = [v for v, _ in sample[4:]]
    peak = point.index(max(point))
    if (
        min(rail) < 1.8
        or max(rail) > 4
        or max(rail) - min(rail) > 0.4
        or not 3 <= peak <= 6
        or max(point) < max(rail) + 3
        or min(y - x for x, y in zip(point, point[1 : peak + 1])) < 0.04
        or min(x - y for x, y in zip(point[peak:], point[peak + 1 :])) < 0.04
    ):
        return
    for j, (q, b) in enumerate(zip(parts, lines)):
        if j == i or not q.covers(apex) or not a.intersects(b):
            continue
        common = a.intersection(b)
        if common.geom_type != "Point" or common.distance(apex) * PX > 4.5:
            continue
        s = b.project(apex)
        if min(s, b.length - s) * PX < 8:
            continue
        u, v = vector(b, s - 7 / PX, 14)
        if abs(u) > 1.25 or v > -13.8:
            continue
        shaft = widths(q, b, ink, s, [-7, -5, -3, -1, 1, 3, 5, 7], True)
        if not shaft or not all(all(op) for w, op in shaft[:2] + shaft[-2:]):
            continue
        breadth = [w for w, op in shaft]
        if min(breadth) < 3 or max(breadth) > 9 or max(breadth) - min(breadth) > 0.4:
            continue
        return dict(
            kind="原字三角收锋和完整竖画",
            strokes=[i + 1, j + 1],
            peak_px=[round(w, 2) for w in point],
            stem_px=[round(w, 2) for w in breadth],
            preceding_px=[round(w, 2) for w in rail],
        )


def corner_under_sweep(alert, parts, lines, ink):
    """Require the exact two legs and matching shoulder of an oblique join."""
    from songti.inspect.landings import oblique_corner

    i = alert["affected"] - 1
    apex = Point(alert["geometry"]["at"])
    v = lines[i]
    t = v.project(apex)
    if min(t, v.length - t) * PX < 13 or v.distance(apex) * PX > 7:
        return
    dx, dy = vector(v, t, -9)
    u, w = vector(v, t, 9)
    if dx > -6 or abs(dy) > 5 or abs(u) > 3 or w > -7:
        return
    for j, (p, axis) in enumerate(zip(parts, lines)):
        if j == i or p.distance(apex) * PX > 0.12:
            continue
        contact = parts[i].intersection(p)
        if contact.is_empty or contact.distance(apex) * PX > 0.12:
            continue
        probe = dict(strokes=[j + 1, i + 1], at=list(contact.centroid.coords[0]))
        if proof := oblique_corner(probe, parts, lines, ink):
            return proof


def crossed_frame(alert, parts, lines, ink):
    """A diagonal passes across *both* sides of an upright-to-rail join."""
    i = alert["affected"] - 1
    apex = Point(alert["geometry"]["at"])
    start = Point(lines[i].coords[0])
    p, a = parts[i], lines[i]
    if (
        a.length * PX < 26
        or start.distance(apex) * PX > 2
        or a.bounds[2] - start.x < 20 / PX
        or visible(p, ink) < 0.75
    ):
        return
    x, y = vector(a, 0, 14)
    if x < 13.9 or abs(y) > 0.4 or not 1 < (apex.y - start.y) * PX < 2.1:
        return
    bar = widths(p, a, ink, 0, [2, 4, 6, 8, 10, 12, 14])
    if not bar or not all(all(t) for v, t in bar[-3:]):
        return
    if max(v for v, t in bar) - min(v for v, t in bar) > 0.12:
        return
    near = [j for j, t in enumerate(parts) if j != i and t.distance(apex) * PX < 0.2]
    for j in near:
        q, b = parts[j], lines[j]
        support = paired_edge(p, q, apex)
        if not support or support[0] > 0.25 or not 2 < support[1] < 4:
            continue
        v, w = vector(b, 0, 20)
        if abs(v) > 0.3 or w > -19.8 or visible(q, ink) < 0.66:
            continue
        arm = clear_body(q, b, ink, [12, 14, 16], True)
        if not arm:
            continue
        for h in near:
            if h == j:
                continue
            r, c = parts[h], lines[h]
            cross = c.intersection(a)
            up = c.intersection(b)
            if cross.geom_type != "Point" or up.geom_type != "Point" or visible(r, ink) < 0.70:
                continue
            if (
                cross.distance(start) * PX > 3
                or up.distance(apex) * PX > 6
                or (cross.x - up.x) * PX < 2
                or cross.y <= up.y
            ):
                continue
            face = p.intersection(r)
            if (
                face.geom_type != "Polygon"
                or face.is_empty
                or not face.covers(cross)
                or not tip_inside(face, start, 10)
            ):
                continue
            t = c.project(face.centroid)
            diag = widths(r, c, ink, t, range(-8, 13, 2))
            if not diag or not all(diag[0][1] + diag[-1][1]) or not all(d[1][1] for d in diag[:6]):
                continue
            breadth = [v for v, o in diag]
            if (
                min(breadth) < 1.5
                or max(breadth) > 7
                or not 1 < breadth[0] - breadth[-1] < 4
                or any(b > a + 0.2 or a - b > 0.8 for a, b in zip(breadth, breadth[1:]))
            ):
                continue
            return dict(
                kind="倾斜笔身贯穿横竖两边",
                strokes=[i + 1, j + 1, h + 1],
                rail_px=[round(v, 2) for v, o in bar],
                stem_px=arm,
                diagonal_px=[round(v, 2) for v in breadth],
            )


def tip_inside(part, start, extent):
    return start.buffer(extent / PX).covers(part)


def lower_foot(alert, parts, lines, ink):
    """The end of a left wall supports a bar and a descending sweep."""
    i = alert["affected"] - 1
    a = lines[i]
    p = parts[i]
    apex = Point(alert["geometry"]["at"])
    tip = Point(a.coords[-1])
    t = a.project(apex)
    if not 1.4 < (a.length - t) * PX < 5 or a.length * PX < 22 or visible(p, ink) < 0.75:
        return
    x, y = vector(a, t, -13)
    if abs(x) > 0.32 or y < 12.8 or not 1.7 < (apex.x - tip.x) * PX < 4.8:
        return
    widths_up = widths(p, a, ink, t, [-9, -7, -5], True)
    if not widths_up:
        return
    stem = [v for v, op in widths_up]
    if (
        min(stem) < 3.5
        or max(stem) > 9
        or max(stem) - min(stem) > 0.2
        or not all(op[0] for v, op in widths_up)
    ):
        return
    near = [j for j, q in enumerate(parts) if j != i and q.distance(apex) * PX < 1.5]
    for j in near:
        b = lines[j]
        pin = Point(b.coords[0])
        seam = paired_edge(p, parts[j], apex)
        if (
            not seam
            or not 1.75 < seam[1] < 4
            or seam[0] > 1.4
            or pin.distance(apex) * PX > 2
            or b.distance(a) * PX < 1.6
        ):
            continue
        dx, dy = vector(b, 0, 12)
        if dx < 11.8 or abs(dy) > 0.3 or visible(parts[j], ink) < 0.70:
            continue
        rail = clear_body(parts[j], b, ink, [5, 7, 9], False)
        if not rail or max(rail) > 4:
            continue
        for h in near:
            if h == j:
                continue
            q, c = parts[h], lines[h]
            u, v = vector(c, 0, 12)
            if (
                u > -4
                or v > -6
                or visible(q, ink) < 0.7
                or q.intersection(p).area * PX**2 > 0.1
                or q.intersection(parts[j]).area * PX**2 > 0.1
            ):
                continue
            join = q.boundary.intersection(p.boundary.buffer(0.25))
            if (
                join.is_empty
                or join.length * PX < 2
                or join.distance(apex) * PX > 1.4
                or not tip_inside(join, apex, 5)
                or q.distance(parts[j]) * PX > 0.05
            ):
                continue
            gaps = [
                LineString([c.interpolate(d / PX), b.interpolate(d / PX)]).difference(ink).length
                * PX
                for d in (6, 9, 12)
            ]
            if gaps[-1] < 3 or gaps[-1] <= gaps[0] + 1:
                continue
            return dict(
                kind="竖脚分别支撑横和下撇",
                strokes=[i + 1, j + 1, h + 1],
                stem_px=[round(v, 2) for v in stem],
                bar_px=rail,
                open_px=[round(d, 2) for d in gaps],
            )
