"""Direct measurements on submitted outlines and trajectories."""

import numpy as np

from songti.inspect.sweep import UNIT, S, fields


def end_coverage(polys, lines, code):
    """Locate substantial unvisited ink beyond a final slanted run.

    The signed horizontal distance runs in the direction of travel. A
    tapered tip may project beyond the median without hiding a solid core.
    Check both the full contour and the amount of interior ink that an
    actual writing tip approaching from this side has yet to reach.
    """
    for i, (poly, line, kind) in enumerate(zip(polys, lines, code, strict=True), 1):
        if kind not in ("3", "4") or poly.geom_type != "Polygon" or len(line) < 2:
            continue
        x, y = line[-1]
        dx = x - line[0][0]
        if abs(dx) * UNIT / S < 8 or (line[0][1] - y) * UNIT / S < 3:
            continue
        extremity = poly.bounds[2] - x if dx > 0 else x - poly.bounds[0]
        if extremity * UNIT / S < 7:
            continue
        thick, dist, off = fields(poly, line)
        v, u = np.where(thick >= 1.45)
        ahead = (u + off[0] - x * UNIT) / S * np.sign(dx)
        vertical = (v + off[1] - y * UNIT) / S
        far = (ahead > 5) & (vertical < 3) & (dist[v, u] > 5)
        if not np.any(far):
            continue
        remaining = float(far.sum() / S**2)
        reach = float(ahead[far].max())
        if remaining >= 4 and reach >= 6.5:
            yield dict(
                kind="末端实心笔段未扫过",
                strokes=[i],
                extent_px=round(extremity * UNIT / S, 2),
                ahead_px=round(reach, 2),
                area_px2=round(remaining, 2),
            )
