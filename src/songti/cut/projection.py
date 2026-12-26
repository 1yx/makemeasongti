"""Inputs to the face mesh, in the target glyph's coordinate system."""

from dataclasses import dataclass
from enum import IntEnum
from pathlib import Path
from typing import NamedTuple

import cv2 as cv
import numpy as np
from shapely import Geometry

from songti.files import filename, read
from songti.geometry import parse, shape


class ProjectionMode(IntEnum):
    """Stable mode numbers in saved search traces. Layout and stroke order are separate."""

    STANDARD = 0
    EXPAND = 1
    BROAD = 2
    COMPONENTS = 3
    DETACHED_FRAME = 4
    PARTITION = 5
    SUBSPANS = 6
    NESTED = 7
    GUIDES = 8
    INSET_GUIDES = 9
    MASS = 10
    SHARED_MASS = 11

    @property
    def uses_guides(self):
        return self in {self.GUIDES, self.INSET_GUIDES, self.MASS, self.SHARED_MASS}


def raster(loops, size=384):
    """Fill shifted contours on the working grid, keeping four fractional bits."""
    canvas = np.zeros((size, size), np.uint8)
    cv.fillPoly(
        canvas,
        [np.rint(p * (size / 1024) * 16).astype(np.int32) for p in loops],
        255,
        shift=4,
    )
    return canvas


def region_mask(region):
    """Rasterize a native region including all holes and disconnected components."""
    return raster(
        [
            np.asarray(ring.coords) + [0, 110]
            for polygon in getattr(region, "geoms", [region])
            for ring in [polygon.exterior, *polygon.interiors]
        ]
    )


class Contour(NamedTuple):
    points: np.ndarray
    polygon: Geometry
    lines: tuple[tuple[np.ndarray, np.ndarray], ...]
    vertices: np.ndarray


@dataclass(frozen=True, eq=False)
class Ink:
    """One immutable font input shared by all attempts in a worker."""

    path: str
    loops: tuple[Contour, ...]
    shape: Geometry
    nodes: np.ndarray
    mask: np.ndarray

    @classmethod
    def load(cls, folder: Path, char: str) -> "Ink":
        record = read(folder / filename(char))
        if record["char"] != char:
            raise ValueError(f"Unexpected font input identifier for {char}")
        path = record["path"]
        loops = tuple(
            Contour(points, polygon, tuple(lines), vertices)
            for points, polygon, lines, vertices in parse(path)
        )
        if not loops:
            raise ValueError(f"Empty font outline for {char}")
        nodes = np.vstack([loop.vertices for loop in loops])
        mask = raster([loop.points + [0, 110] for loop in loops])
        for loop in loops:
            loop.points.flags.writeable = loop.vertices.flags.writeable = False
            for start, end in loop.lines:
                start.flags.writeable = end.flags.writeable = False
        nodes.flags.writeable = mask.flags.writeable = False
        return cls(path, loops, shape(loops), nodes, mask)


class Projection(NamedTuple):
    """A complete set of guides and candidate internal seams for one layout."""

    paths: list[list[np.ndarray]]
    guides: list[np.ndarray]
    matches: list[dict]
    cuts: list[np.ndarray]
    locks: dict
