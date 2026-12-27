"""Trace a pair of finished pens through common ink at display scale.

A crossing has a meeting of the moving tips inside the same connected
region. At a contact, inspect where the two pens enter and leave the ink,
including when a terminal runs down the inside of a horizontal neighbour.
The tests consume only saved vectors. Neither cutting points nor component
names are available here.
"""

from itertools import combinations

from shapely.geometry import LineString, Point
from shapely.ops import nearest_points

PX = 100 / 1024


def faces(geometry):
    if geometry.is_empty:
        return
    if geometry.geom_type == "Polygon":
        yield geometry
    else:
        for child in getattr(geometry, "geoms", ()):
            yield from faces(child)


def embedded_tip(carrier, axis, other, face):
    """A pen finishes *along* a thin bar, rather than going across it.

    Both shoulders must continue on the same straight strip of original
    size. A stem or a sweep starting on a diagonal is not such a finish.
    """
    end = Point(other.coords[-1])
    if face.distance(end) > 1 or other.intersection(face).length * PX < 2:
        return
    t = axis.project(face.centroid)
    if min(t, axis.length - t) * PX < 7:
        return
    left, mid, right = (axis.interpolate(t + d / PX) for d in (-6, 0, 6))
    if abs(left.y - right.y) * PX > 1 or LineString([left, right]).distance(mid) * PX > 0.35:
        return
    sections = []
    for c in (left, mid, right):
        section = carrier.intersection(LineString([(c.x, c.y - 60), (c.x, c.y + 60)]))
        if section.geom_type != "LineString" or not 1.5 <= section.length * PX <= 4:
            return
        sections.append(section.bounds)
    if any((max(v) - min(v)) * PX > 0.4 for v in zip(*(bounds[1::2] for bounds in sections))):
        return
    tip = other.interpolate(max(0, other.length - 5 / PX))
    if tip.y - end.y < 12:
        return
    return dict(
        run=round(other.intersection(face).length * PX, 2),
        height=round((sections[1][3] - sections[1][1]) * PX, 2),
    )


def broken_wall(joint, a, b, first, second):
    """A long, straight stem contact becomes disconnected on export.

    A sliver at one end, an isolated point at the other and no continuous
    common edge: the two independently closed rings disagree about the
    topology of the same nearly vertical side. Report this separately
    from visible overlaps; it is a vector junction, not missing screen ink.
    """
    if joint.geom_type != "GeometryCollection" or joint.area < 0.01:
        return
    for point in joint.geoms:
        if point.geom_type != "Point":
            continue
        for face in faces(joint):
            s, t = nearest_points(point, face)
            if (
                abs(s.y - t.y) * PX < 1.5
                or abs(s.x - t.x) > 0.12 * abs(s.y - t.y)
                or not any(
                    trace.bounds[2] - trace.bounds[0] < 0.12 * trace.length
                    and trace.length * PX >= 10
                    for trace in (first, second)
                )
            ):
                continue
            seam = LineString([s, t])
            if not (a.boundary.buffer(0.05).covers(seam) and b.boundary.buffer(0.05).covers(seam)):
                continue
            if seam.intersection(joint).length > 0.1:
                continue
            return dict(
                start=list(s.coords[0]),
                end=list(t.coords[0]),
                span=round(s.distance(t) * PX, 2),
                ink_units=round(face.area, 4),
            )


def side_overlap(joint, stem, down, sweep, across, ink):
    """Find duplicate ink at one end of an otherwise shared diagonal.

    Measure the filled intersection, the two pen motions and the common
    boundary on paper. A crossing uses the shared area, a side blot sits
    off both trajectories and cuts into the adjacent stroke.
    """
    if down.length < 60 or down.bounds[2] - down.bounds[0] > 0.12 * down.length:
        return
    head = Point(down.coords[0])
    width = stem.area / down.length
    if not 0 < width < down.length / 2 or head.y <= down.coords[-1][1]:
        return
    if joint.area > width**2 / 4 or not down.disjoint(across):
        return
    # The adjacent stroke continues *past* this head, on a diagonal.
    along = across.project(head)
    if min(along, across.length - along) < width / 2:
        return
    before, after = (across.interpolate(along + d) for d in (-width / 2, width / 2))
    if min(abs(before.x - after.x), abs(before.y - after.y)) < width / 4:
        return
    for patch in faces(joint):
        center = patch.centroid
        if (
            patch.area < 0.01
            or head.distance(center) > width
            or patch.intersects(down)
            or patch.intersects(across)
            or patch.distance(ink.boundary) > 0.02
            or not ink.contains(center)
        ):
            continue
        # A thin band tolerates coordinate rounding along coincident edges.
        # Require a sustained contact and a real bulge beyond that band.
        contact = sweep.boundary.intersection(stem.boundary.buffer(0.02))
        contact = contact.intersection(head.buffer(1.5 * width))
        if (
            contact.length < width / 2
            or patch.distance(contact) > 0.05
            or center.distance(sweep.boundary) < 0.05
        ):
            continue
        return dict(
            at=[round(center.x, 3), round(center.y, 3)],
            ink_units=round(patch.area, 4),
            area_px2=round(patch.area * PX**2, 4),
            contact=round(contact.length, 3),
        )


def warnings(polys, lines, ink):
    for i, j in combinations(range(len(polys)), 2):
        p, q = polys[i], polys[j]
        if not p.intersects(q):
            continue
        x, y = lines[i], lines[j]
        joint = p.intersection(q)
        if wall := broken_wall(joint, p, q, x, y):
            yield dict(kind="竖边接缝拓扑断开", strokes=[i + 1, j + 1], geometry=wall)
        if joint.area > 0.01:
            for a, b in ((i, j), (j, i)):
                if spot := side_overlap(joint, polys[a], lines[a], polys[b], lines[b], ink):
                    yield dict(
                        kind="竖首侵入相邻斜笔", strokes=[a + 1], neighbor=b + 1, geometry=spot
                    )
        if joint.area * PX**2 < 1:
            continue
        meeting = x.intersection(y)
        for face in faces(joint):
            area = face.area * PX**2
            if area < 1:
                continue
            xy = face.centroid
            loc = [round(xy.x, 2), round(xy.y, 2)]
            if meeting.is_empty or meeting.distance(face) * PX > 0.25:
                yield dict(
                    kind="重叠区两笔未相交", strokes=[i + 1, j + 1], at=loc, area=round(area, 2)
                )
                continue
            contact = [
                min(face.distance(Point(line.coords[end])) for end in (0, -1)) * PX
                for line in (x, y)
            ]
            if max(contact) < 0.5 and min(contact) < 0.1:
                yield dict(
                    kind="两笔首尾共用实心区",
                    strokes=[i + 1, j + 1],
                    at=loc,
                    area=round(area, 2),
                    ends=[round(v, 2) for v in contact],
                )
                continue
            if min(contact) > 0.1:
                continue
            for carrier, axis, other, stroke in ((p, x, y, j + 1), (q, y, x, i + 1)):
                if details := embedded_tip(carrier, axis, other, face):
                    yield dict(
                        kind="收笔进入相邻横画",
                        strokes=[stroke],
                        at=loc,
                        neighbor=i + 1 if stroke == j + 1 else j + 1,
                        geometry=details,
                    )
