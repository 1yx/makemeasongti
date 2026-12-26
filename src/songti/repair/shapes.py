"""Immutable polygons shared within a local repair search."""

from functools import lru_cache

from songti.geometry import parse, shape


@lru_cache(maxsize=512)
def poly(path):
    return shape(parse(path))
