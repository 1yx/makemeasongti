"""Join a shaft to the full lower edge of a diagonal, before median fitting."""

from dataclasses import dataclass

from shapely.geometry import LineString, Point, Polygon

from songti.cut.joins.intersecting_stems import ordered


@dataclass(frozen=True)
class Cap:
    stem: int
    neighbor: int
    ledge: tuple[tuple[float, float], tuple[float, float]]
    anchor: tuple[float, float]
    outline: Polygon

    def note(self):
        return dict(
            rule="竖首沿邻笔斜边接合",
            strokes=[self.stem + 1, self.neighbor + 1],
            ledge=self.ledge,
            anchor=self.anchor,
        )


def _ledges(ring):
    """Walk clockwise up a flank, across a shelf and up an inclined face."""
    for k, left in enumerate(ring):
        foot, inner, top = ring[k - 1], ring[(k + 1) % len(ring)], ring[(k + 2) % len(ring)]
        if (
            foot[0] == left[0]
            and foot[1] < left[1] == inner[1] < top[1]
            and 0 < inner[0] - left[0] < top[0] - inner[0]
        ):
            yield k, foot, left, inner, top


def _supports(rings, i, foot, left, inner, top):
    """The other pen must already carry the entire oblique edge."""
    for j, other in enumerate(rings):
        if i == j:
            continue
        for n, corner in enumerate(other):
            if (
                other[n - 1] == top
                and corner[0] == left[0]
                and foot[1] <= corner[1] < left[1]
                and LineString([corner, top]).distance(Point(inner)) < 1e-5
            ):
                yield j, corner


def stepped_caps(parts, ink):
    """Remove only a redundant triangle, keeping real crossings and serifs.

    Both ends of the sloping edge must touch the original ink boundary.
    The shelf may meet a plain shaft or one with a projecting shoulder.
    """
    if ink.is_empty or not ink.is_valid:
        return
    rings = [
        ordered(p)
        if p.geom_type == "Polygon" and not p.is_empty and not p.interiors and p.is_valid
        else []
        for p in parts
    ]
    for i, ring in enumerate(rings):
        for k, foot, left, inner, top in _ledges(ring):
            edges = list(_supports(rings, i, foot, left, inner, top))
            if len(edges) != 1:
                continue
            j, corner = edges[0]
            if any(ink.boundary.distance(Point(p)) > 0.001 for p in (top, corner)):
                continue
            # An intentional head extending through the sweep shares more
            # than this wedge. A third owner makes reassignment ambiguous.
            wedge = Polygon([left, inner, corner])
            if wedge.area <= 0.001 or not ink.covers(wedge):
                continue
            if (parts[i].intersection(parts[j]) ^ wedge).area > 0.001:
                continue
            if any(
                p.intersection(wedge).area > 0.001 for n, p in enumerate(parts) if n not in (i, j)
            ):
                continue
            cycle = ring[k:] + ring[:k]
            outline = Polygon([corner, *cycle[2:]])
            if not outline.is_valid or (outline - parts[i]).area > 0.001:
                continue
            if (parts[i] - outline - parts[j]).area > 0.001:
                continue
            yield Cap(i, j, (left, inner), corner, outline)
            break
