"""Use catalog stroke directions when no transferable layout fits."""

import numpy as np
from shapely.geometry import LineString

from songti.cut.library import active_library
from songti.cut.projection import Projection, raster
from songti.cut.projection import ProjectionMode as Mode


def project_guides(k, mode) -> Projection:
    from songti.cut.retrieval import transfer as t

    native = active_library().ink(k)
    ink, target = native.shape, native.mask
    guides = [np.array(a["points"], float) for a in active_library().structures[k]]
    b = np.array(ink.bounds).reshape(2, 2)
    a = t.box(np.vstack(guides))
    # A fixed inset can reverse a short horizontal or upright. Use the
    # middle half of that axis whenever the usual margin would close it.
    margin = 55 if mode == Mode.INSET_GUIDES else 24
    span = b[1] - b[0]
    inset = np.where(span <= 2 * margin, span / 4, margin)
    destination = b + np.array([inset, -inset])
    matches = []
    paths = []
    projected = []
    for i, guide in enumerate(guides):
        name = t.seq(k)[i][0]
        if len(guide) < 2 or not np.isfinite(guide).all():
            raise ValueError(f"Invalid structure guide at stroke {i + 1}")
        v = t.fit(guide, a, destination)
        width = 16 if name == "横" else 32
        path = LineString(v).buffer(width, join_style="mitre")
        paths.append([np.asarray(path.exterior.coords[:-1])])
        projected.append(v)
        matches.append(
            {
                "char": "骨架",
                "source": 1,
                "target": i + 1,
                "slots": [i + 1],
                "count": 1,
                "score": 1.0,
                "classes": ["笔顺"],
                "bounds": t.box(v).tolist(),
            }
        )
    if mode == Mode.MASS:
        paths, projected = register_mass(target, paths, projected)
    return Projection(paths, projected, matches, [], {})


def register_mass(target, paths, guides):
    """Align cumulative ink along each axis, preserving the order of guides."""
    mask = raster([p[0] + [0, 110] for p in paths])
    grid = [np.arange(mask.shape[1 - axis]) / 0.375 - y for axis, y in enumerate((0, 110))]

    def cumulative(img, axis):
        mass = img.sum(axis=axis, dtype=float)
        total = mass.sum()
        if not total:
            raise ValueError("Cannot align an empty mask")
        return (np.cumsum(mass) - 0.5 * mass) / total

    mapping = []
    for axis, coords in enumerate(grid):
        source = cumulative(mask, axis)
        reference = cumulative(target, axis)
        mapping.append(np.interp(source, reference, coords))

    def bend(p):
        fitted = np.stack([np.interp(p[:, axis], grid[axis], mapping[axis]) for axis in (0, 1)], 1)
        return 0.3 * p + 0.7 * fitted

    return [[bend(p) for p in st] for st in paths], list(map(bend, guides))


def directed_snap(p, other, nodes, corners):
    """Allow extra reach along long cut lines, penalizing transverse movement."""
    axis = other - p
    stretch = np.linalg.norm(axis)
    radius = min(95, max(35, 0.28 * stretch))

    def choose(pts):
        vec = pts - p
        d = np.linalg.norm(vec, axis=1)
        offset = np.abs(vec[:, 0] * axis[1] - vec[:, 1] * axis[0]) / max(1, stretch)
        cost = d + 1.8 * offset
        return pts[cost.argmin()], cost.min()

    a, cost = choose(nodes)
    if len(corners):
        b, alt = choose(corners)
        if alt < cost + 22 and alt < radius:
            return b
    return a if cost < radius else p
