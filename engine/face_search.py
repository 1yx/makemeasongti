"""Search adjacent ink cells when a local seam needs several edits at once.

The fit scores only rank proposals. A candidate still needs the complete
contour, adjacency and ownership checks and must reproduce the original ink.
"""

from functools import lru_cache
from itertools import combinations

import numpy as np
import shapely as sh
from shapely.ops import polygonize, unary_union

from engine.joint_seam import solid
from engine.seam_review import through
from engine.shape_guard import detours, encode


def crossing_core(a, b):
    """Two opposing burrs can split both polygons without a crossing cell."""
    if not through(a, b):
        return False
    cell = a.intersection(b)
    width = min(a.area / a.length, b.area / b.length)
    return cell.area > 0.1 * width * cell.length


def seek(k, result, rows, banks):
    ps, priors, *_, faces, ink = result
    names = [r["name"] for r in rows]
    bad = {i for i, r in enumerate(rows) if r["reason"]}
    if (
        not all(n in banks for n in names)
        or len(bad) > 8
        or any(p.is_empty for p in ps)
    ):
        return
    cells = [
        p
        for p in polygonize(
            unary_union(
                [g.boundary for g in ps if g.boundary is not None]
                + [g.boundary for g in faces]
            )
        )
        if p.area > 0.0000001 and ink.contains(p.representative_point())
    ]
    if not cells or len(cells) > 300:
        return
    crossings = [
        (i, j)
        for i, j in combinations(range(len(ps)), 2)
        if solid(ps[i])
        and solid(ps[j])
        and ps[i].intersects(ps[j])
        and crossing_core(ps[i], ps[j])
    ]
    centers = sh.point_on_surface(cells)
    owners = sh.contains(np.array(ps)[:, None], centers)
    neighbors = sh.touches(np.array(cells)[:, None], cells)
    ids = [tuple(np.flatnonzero(row)) for row in owners]

    @lru_cache(None)
    def score(i, idx):
        if idx == ids[i]:
            g = ps[i]
        else:
            g = unary_union([cells[j] for j in idx])
        if g.is_empty:
            return 10, g
        if not solid(g):
            return 0.85 + 0.12 * len(sh.get_parts(g)), g
        c, _, im, aspect, area = banks[names[i]]
        img, ar = encode(g)
        img = img.astype(np.float32) / 255
        pick = np.argsort(np.where(np.asarray(c) == k, np.inf, abs(aspect - ar)))[:80]
        pick = [j for j in pick if c[j] != k]
        if not pick:
            return 1, g
        delta = np.abs(im[pick] - img).sum(1) / (
            area[pick] + img.sum() + 1e-6
        ) + 0.16 * np.abs(aspect[pick] - ar)
        prior = priors[i]
        return float(np.min(delta)) + 0.25 * (
            1 - g.intersection(prior).area / (g.union(prior).area or 1)
        ) + 0.22 * bool(next(detours(g), None)), g

    state = tuple(ids)

    def changes(state):
        mask = np.zeros_like(owners)
        for i, t in enumerate(state):
            mask[i, list(t)] = 1
        for f in range(len(cells)):
            old = set(np.flatnonzero(mask[:, f]))
            adj = set(np.flatnonzero(mask[:, neighbors[f]].any(1)))
            if not bad.intersection(old | adj):
                continue
            options = [{j} for j in adj] + [
                old | {j} for j in adj - old if len(old) == 1
            ]
            for opt in options:
                dif = old ^ opt
                if not dif or not dif.intersection(bad):
                    continue
                alt = list(state)
                for j in dif:
                    alt[j] = tuple(sorted(set(alt[j]) ^ {f}))
                yield tuple(alt)

    def energy(t):
        score0 = sum(score(i, idx)[0] for i, idx in enumerate(t))
        return score0

    seen = {state}
    beam = [state]
    best = energy(state)
    for _ in range(7):
        opts = set()
        for t in beam:
            opts.update(changes(t))
        opts -= seen
        if not opts:
            break
        seen.update(opts)
        beam = sorted(opts, key=lambda t: (energy(t), t))[:4]
        for t in beam:
            val = energy(t)
            if val > best - 0.035:
                break
            trial = [score(i, v)[1] for i, v in enumerate(t)]
            if not all(map(solid, trial)):
                continue
            if unary_union(trial).symmetric_difference(ink).area > 0.001:
                continue
            if any(not crossing_core(trial[i], trial[j]) for i, j in crossings):
                continue
            best = val
            yield trial
