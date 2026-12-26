"""Immutable polygons shared within a local repair search."""

from functools import lru_cache

from songti.geometry import parse, shape


@lru_cache(maxsize=512)
def poly(path):
    return shape(parse(path))


def overlaps_third(parts, i, j, patch):
    """A two-stroke proposal must not reassign ink belonging to a third pen.

    Sharing only a point or an edge is fine. Ignore polygon arithmetic noise
    below one thousandth of a square font unit.
    """
    if patch.is_empty:
        return False
    return any((patch & part).area > 0.001 for k, part in enumerate(parts) if k != i and k != j)
