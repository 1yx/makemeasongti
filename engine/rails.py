"""Restore crossing strips only where target ink and long parallel edges agree."""

from collections import defaultdict

import numpy as np
import shapely as sh
from shapely.ops import unary_union
from transfer import seq


def lineBand(poly, axis):
    pts = np.array(poly.exterior.coords)
    key = 1 - axis
    delta = np.diff(pts, axis=0)
    lengths = defaultdict(float)
    for p, (u, v) in zip(pts, delta[:, [axis, key]]):
        if abs(v) < 0.01 and abs(u) > 6:
            lengths[p[key]] += abs(u)
    if not lengths:
        return
    h = max(lengths, key=lengths.get)
    others = [
        t
        for t in lengths
        if (19 if axis == 0 else 35) < abs(t - h) < (46 if axis == 0 else 90)
    ]
    if not others:
        return
    lo, hi = sorted([h, max(others, key=lengths.get)])
    if lengths[lo] + lengths[hi] < 0.5 * (np.ptp(pts[:, axis])):
        return
    return lo, hi


def straighten(k, final, ink, guides):
    for j, ((name, *_), poly) in enumerate(zip(seq(k), final)):
        if name not in ("横", "竖") or poly.geom_type != "Polygon":
            continue
        a = int(name == "竖")
        band = lineBand(poly, a)
        if not band:
            continue
        low, high = band
        x0, x1 = poly.bounds[a::2]
        if x1 - x0 < 165:
            continue
        x0 += 16
        x1 -= min(112 if a == 0 else 65, (x1 - x0) * 0.28)
        if x1 <= x0:
            continue

        def rect(l, h):
            return sh.box(x0, l, x1, h) if a == 0 else sh.box(l, x0, h, x1)

        core = rect(low, high)
        inside = ink.intersection(core)
        if inside.area < 0.98 * core.area:
            continue
        # Leave serifs and end caps untouched. Share crossing ink, trim spurs only when covered.
        neighbors = unary_union(
            [q for m, q in enumerate(final) if m != j and q.intersects(poly)]
        )
        trim = rect(low - 40, high + 40).difference(core).intersection(neighbors)
        candidate = poly.difference(trim).union(inside)
        if (
            candidate.symmetric_difference(poly).area > 0.01
            and candidate.geom_type == "Polygon"
            and abs(candidate.area - poly.area) < 0.18 * poly.area
        ):
            final[j] = candidate
    return final
