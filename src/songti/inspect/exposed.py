"""Physical edges exposed to empty paper and interior changes of direction."""

import math

import numpy as np
from shapely import distance, points
from shapely.geometry import Point

PX = 100 / 1024


def excursions(poly, edge):
    if poly.geom_type != "Polygon" or poly.is_empty:
        return
    a = np.asarray(poly.exterior.coords)[:-1]
    # Compare every boundary vertex and the interior of the interval to
    # the original ink. A junction can have both endpoints on its rim.
    b = np.roll(a, -1, axis=0)
    d = distance(points(np.vstack([a, (a + b) * 0.5])), edge)
    near = d[: len(a)] < 0.45
    anchors = np.where(near)[0]
    if len(anchors) < 2:
        return
    ring = np.vstack([a, a])
    for start, end in zip(anchors, np.r_[anchors[1:], anchors[0] + len(a)]):
        if end <= start + 1:
            continue
        section = ring[start : end + 1]
        v = section[-1] - section[0]
        norm = np.linalg.norm(v)
        if norm < 1:
            continue
        along = np.diff(section, axis=0)
        length = np.linalg.norm(along, axis=1).sum()
        offset = section - section[0]
        transverse = offset[:, 0] * v[1] - offset[:, 1] * v[0]
        to = np.argmax(abs(transverse))
        width = abs(transverse[to]) / norm
        if width < 1.5:
            continue
        projection = offset @ v / (norm * norm)
        overshoot = max(-min(projection), max(projection) - 1) * norm
        area = abs(np.sum(offset[:-1, 0] * along[:, 1] - offset[:-1, 1] * along[:, 0])) * 0.5
        yield dict(
            from_xy=section[0].round(2).tolist(),
            to_xy=section[-1].round(2).tolist(),
            at=section[to].round(2).tolist(),
            width=round(width * PX, 3),
            across=round(norm * PX, 3),
            length=round(length * PX, 3),
            extra=round((length - norm) * PX, 3),
            over=round(overshoot * PX, 3),
            area=round(area * PX**2, 3),
            edges=len(along),
        )


def changes_of_direction(polys, traces, ink):
    """Flag a return toward the same rim, or a displaced edge away from both tips.

    The incoming strokes and cut choices are unavailable. The reported span
    runs from one point in contact with the original contour to the next.
    """
    all_rows = []
    outline = ink.boundary
    for i, poly in enumerate(polys, 1):
        for r in excursions(poly, outline):
            p = Point(r["at"])
            line = traces[i - 1]
            travel = line.project(p)
            r["to_end"] = round(min(travel, line.length - travel) * PX, 3)
            all_rows.append((i, r))
    for i, r in all_rows:
        exposed = r["over"] > 0.50
        inner = r["to_end"] >= 2.5 and r["width"] > 0.75
        acute = r["across"] < 4.5 and r["width"] > 0.90 and r["width"] > 0.26 * r["across"]
        if not (exposed or inner or acute or r["edges"] >= 3 and r["width"] > 0.75):
            continue
        shared = {
            j
            for j, q in all_rows
            if i != j and math.dist(r["at"], q["at"]) < 0.6 and q["width"] > 0.15
        }
        if not (exposed or inner or (shared and (r["to_end"] > 0.6 or r["edges"] >= 3))):
            continue
        yield dict(kind="原字内部笔缘转折", strokes=sorted(shared | {i}), affected=i, geometry=r)
