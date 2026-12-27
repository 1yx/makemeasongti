"""Polygon utilities for proposing local exchanges of ink."""

from shapely.geometry import LineString, Polygon
from shapely.ops import polygonize, unary_union


def good(p):
    return (
        p.geom_type == "Polygon"
        and p.is_valid
        and not p.is_empty
        and all(Polygon(r).area < 20 for r in p.interiors)
    )


def cut(g, a, b):
    net = unary_union([g.boundary, LineString([a, b])])
    return [p for p in polygonize(net) if p.area > 1 and g.contains(p.representative_point())]


def pieces(g):
    if g.geom_type == "Polygon":
        return [g]
    return [x for x in getattr(g, "geoms", []) if x.geom_type == "Polygon" and x.area > 1]
