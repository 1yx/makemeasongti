"""Inspect a contact in the moving frame of each stroke.

Use the *final* brush trajectory to measure where the joint would be painted.
A seam on the side of a stroke, for instance, should not run several pixels
across a part of the page the moving tip never visits. This also finds a
truncated line when the other stroke appears to paint its remaining length.
The functions do not select cuts or reference templates.
"""

from dataclasses import dataclass
from itertools import combinations
from math import hypot

from shapely.geometry import LineString, Point, box
from shapely.ops import linemerge

from songti.inspect.independent import align, edge_break

PX = 100 / 1024


def segments(region):
    if region.is_empty:
        return
    if region.geom_type == "LineString":
        if region.length > 0.01:
            yield region
    else:
        for part in getattr(region, "geoms", ()):
            yield from segments(part)


def contact_lines(region):
    edges = list(segments(region))
    if len(edges) == 1:
        yield edges[0]
    elif edges:
        yield from segments(linemerge(edges))


def tangent(p, q):
    u = q.x - p.x
    v = q.y - p.y
    h = max(0.001, hypot(u, v))
    return u / h, v / h


@dataclass(frozen=True)
class Motion:
    number: int
    first: bool
    near: float
    remaining: float
    along: float
    mid: float
    far: float
    dx: float
    dy: float
    tip: Point
    at: Point

    def detail(self):
        return dict(
            stroke=self.number,
            first=self.first,
            tip=round(self.near, 2),
            travel=round(self.remaining, 2),
            tangent=[round(self.dx, 3), round(self.dy, 3)],
            along=round(self.along, 3),
            middle=round(self.mid, 2),
            reach=round(self.far, 2),
        )


def motion(i, line, seam):
    start, end = [Point(line.coords[n]) for n in (0, -1)]
    before, after = start.distance(seam), end.distance(seam)
    u = line.project(seam.centroid)
    a, b = (line.interpolate(n) for n in (max(0, u - 60), min(line.length, u + 60)))
    dx, dy = tangent(a, b)
    left, right = Point(seam.coords[0]), Point(seam.coords[-1])
    x, y = tangent(left, right)
    return Motion(
        i + 1,
        before < after,
        min(before, after) * PX,
        min(u, line.length - u) * PX,
        abs(x * dx + y * dy),
        line.distance(seam.centroid) * PX,
        max(line.distance(p) for p in (left, right)) * PX,
        dx,
        dy,
        start if before < after else end,
        line.interpolate(u),
    )


def interrupted_wall(axis, seam, ink, lines):
    """A blunt upright ends at a bar, despite a full-width further run
    of raw ink in the *same direction*, unsupported by any other path.
    """
    if abs(axis.dx) > 0.09 or axis.dy > -0.97 or axis.near > 0.55 or axis.along > 0.12:
        return
    if not 3.5 <= seam.length * PX <= 10:
        return
    dy = 1 if axis.first else -1
    x, y = axis.tip.coords[0]
    w = seam.length * 0.29
    column = LineString([(x, y), (x, y + dy * 8 / PX)]).buffer(w, cap_style=2)
    if not ink.covers(column):
        return
    top = Point(x, y + dy * 7.5 / PX)
    nearest = min(top.distance(line) for line in lines) * PX
    if nearest > 4:
        return dict(span=8, half_width=round(w * PX, 2), clearance=round(nearest, 2))


def bar_thickness(p, a):
    """A supporting rail measured away from the meeting of tips."""
    if a.dx < 0.98 or abs(a.dy) > 0.1:
        return
    widths = []
    y = a.at.y
    steps = (60, 90, 120) if a.first else (-60, -90, -120)
    for d in steps:
        x = a.at.x + d
        segment = p.intersection(LineString([(x, y - 48), (x, y + 48)]))
        if segment.is_empty or segment.geom_type != "LineString":
            continue
        hi, lo = segment.bounds[3], segment.bounds[1]
        if lo < y < hi and 1.5 < (hi - lo) * PX < 4.2:
            widths.append((lo, hi))
    if len(widths) < 2:
        return
    low = min(r[0] for r in widths)
    high = max(r[1] for r in widths)
    if (high - low) * PX < 4.4:
        return low, high


def turned_back(line):
    start = Point(line.coords[0])
    hi = line.bounds[2]
    return (hi - start.x) * PX > 12 and (hi - line.coords[-1][0]) * PX > 5


def concerns(a, b, seam, zone, polys, lines, ink):
    p = polys[a.number - 1]
    x = lines[a.number - 1]
    dy = abs(seam.coords[-1][1] - seam.coords[0][1])
    length = seam.length * PX
    # A long lateral extension receives a second pen at the far tip.
    # Only implicate the latter when it is itself visibly interrupted.
    if a.mid > 10 and a.far > 11:
        target = [a.number]
        if b.near < 0.6 and b.along < 0.25:
            target.append(b.number)
        elif b.near < 7 and b.along > 0.8 and zone.area * PX**2 > 4:
            # The same two paths cross further down, yet this separate
            # horizontal leg is too far from either moving path.
            target.append(b.number)
        yield "长笔段远离本笔中线", target, {}
    if (
        a.far >= 8
        and a.remaining > 8
        and a.mid > 5
        and a.along < 0.55
        and b.near < 0.65
        and b.first
        and length >= 3
    ):
        yield "笔身侧面伸入相邻起笔", [a.number, b.number], {}
    # The outline runs past the start or finish in the same longitudinal
    # direction. The part beyond the pen need not contain thick ink.
    if (
        a.remaining < 1
        and a.near > 1
        and a.far > 7.5
        and a.along > 0.85
        and abs(a.dx) < 0.12
        and dy * PX > 7.5
    ):
        yield "接触边超出竖段端点", [a.number], {}
    if (
        b.remaining > 8
        and b.dx > 0.98
        and abs(b.dy) < 0.12
        and (more := interrupted_wall(a, seam, ink, lines))
    ):
        yield "竖端外仍有无轨迹实心笔段", [a.number], more
    if a.dx > 0.98 and abs(a.dy) < 0.1 and b.dy < -0.60:
        height = dy * PX
        if a.near < 0.7 and b.near < 4 and abs(b.dx) < 0.25 and height >= 3.5 and a.far > 3.5:
            rail = bar_thickness(p, a)
            if rail:
                # Measure the entire moving end, including the cap lying
                # *past* the join. A diagonal cut through that cap can
                # itself be almost contained by the horizontal rail.
                x0, y0, x1, y1 = seam.bounds
                terminal = p.intersection(box(x0 - 2, y0 - 45, x1 + 2, y1 + 45))
                offset = max(rail[0] - terminal.bounds[1], terminal.bounds[3] - rail[1]) * PX
                if offset > 1.25:
                    yield (
                        "横端随竖向接触边折出",
                        [a.number, b.number],
                        dict(overshoot=round(offset, 2)),
                    )
        if a.near > 5 and a.remaining > 6 and b.near < 0.65 and a.far > 4.5 and height > 3:
            rail = bar_thickness(p, a)
            if rail:
                shift = max(rail[0] - seam.bounds[1], seam.bounds[3] - rail[1]) * PX
                if shift > 1.5:
                    yield (
                        "横画中途沿端部斜切",
                        [a.number, b.number],
                        dict(overshoot=round(shift, 2)),
                    )
    if (
        not a.first
        and a.near < 0.55
        and a.dx < -0.6
        and a.dy < -0.35
        and b.first
        and b.near < 4.5
        and b.dy < -0.95
        and b.along > 0.86
        and length > 1.5
        and turned_back(x)
    ):
        yield "回锋末端沿邻竖下行", [a.number, b.number], {}
    if (
        not a.first
        and b.first
        and max(a.near, b.near) < 0.55
        and a.dx < -0.85
        and b.dx < -0.85
        and a.dx * b.dx + a.dy * b.dy > 0.92
        and length >= 3
    ):
        other = lines[b.number - 1]
        extension = (b.tip.x - other.interpolate(min(other.length, 14 / PX)).x) * PX
        if extension > 9:
            yield "左行笔段跨接缝继续", [a.number, b.number], dict(extension=round(extension, 2))
    if (
        a.first
        and a.near < 0.5
        and a.remaining < 1
        and 0.55 < a.along < 0.95
        and b.remaining > 7
        and b.dx < -0.25
        and b.dy < -0.2
    ):
        spike = edge_break(polys[b.number - 1], lines[b.number - 1])
        if spike:
            apex = Point(spike[1:])
            left, right = Point(seam.coords[0]), Point(seam.coords[-1])
            distance = min(left.distance(apex), right.distance(apex))
            # One side of the incoming tip is cut back by the tooth.
            # The end of this very seam has to be the displaced corner,
            # and it must lie in front of the incoming tip.
            projection = (apex.x - a.tip.x) * a.dx + (apex.y - a.tip.y) * a.dy
            if distance < 1 and projection * PX > 1 and a.tip.distance(apex) * PX > 1:
                yield (
                    "起笔断面与邻笔尖角相交",
                    [a.number],
                    dict(notch=spike, cut=round(projection * PX, 2)),
                )


def printed_joins(polys, lines, marks):
    """Inspect correlated losses with the official red-ink positions.

    A stroke runs down and left into the part of the page assigned to a
    second pen in the printed table. In the same place the next trajectory
    starts late. Both excursions must account for the same physical run.
    """

    def describe(p):
        left_x, b, r, t = p.bounds
        c = p.centroid
        return c.x, -c.y, left_x, -t, r, -b

    if len(marks) != len(lines):
        return
    page = align(marks)
    written = align([describe(p) for p in polys])
    delta = written - page
    for i in (delta[:, 5] > 0.09).nonzero()[0]:
        i = int(i)
        end = Point(lines[i].coords[-1])
        for j in (delta[:, 2] > 0.09).nonzero()[0]:
            j = int(j)
            if i == j or not polys[i].intersects(polys[j]):
                continue
            tip = Point(lines[j].coords[0])
            if tip.distance(polys[i]) * PX > 1 or not 6 < tip.distance(end) * PX < 23:
                continue
            dx, dy = (tip.x - end.x) * PX, (tip.y - end.y) * PX
            if min(dx, dy) < 3 or lines[j].bounds[2] - tip.x < 12 / PX:
                continue
            if lines[i].length - lines[i].project(tip) > 25 / PX:
                continue
            yield dict(
                kind="规范逐笔图折段归属不符",
                strokes=[i + 1, j + 1],
                from_end=[round(dx, 2), round(dy, 2)],
                below=round(float(delta[i, 5]), 3),
                left=round(float(delta[j, 2]), 3),
            )


def warnings(polys, lines, ink):
    for i, j in combinations(range(len(polys)), 2):
        p, q = polys[i], polys[j]
        if not p.intersects(q):
            continue
        region = p.intersection(q)
        if region.length * PX < 1.5:
            continue
        for seam in contact_lines(region):
            if seam.length * PX < 1.5:
                continue
            a = motion(i, lines[i], seam)
            b = motion(j, lines[j], seam)
            for first, other in ((a, b), (b, a)):
                for kind, strokes, extra in concerns(first, other, seam, region, polys, lines, ink):
                    ends = [[round(v, 2) for v in seam.coords[t]] for t in (0, -1)]
                    yield dict(
                        kind=kind,
                        strokes=strokes,
                        seam=ends,
                        own=first.detail(),
                        neighbor=other.detail(),
                        **extra,
                    )
