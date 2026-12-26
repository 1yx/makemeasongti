"""Pair unordered ink regions with the structural skeleton.

A locally attractive region can be the only viable choice for another slot.
Find a complete one-to-one assignment before fitting any output medians.
"""

from __future__ import annotations

import numpy as np
from shapely.geometry import Polygon

from songti.cut.joins.joint_seam import solid
from songti.cut.library import active_library
from songti.cut.projection import region_mask
from songti.cut.retrieval.bands import operand_blocks
from songti.cut.retrieval.donor_projection import describe_match, skeleton_reference
from songti.cut.retrieval.transfer import box, choices, donor, fit, glyph, pick, seq


def assignment(cost: np.ndarray) -> np.ndarray:
    """Minimum-cost square assignment. Infinite entries forbid a pairing.

    Rows are stroke slots, columns are pieces of ink. This is the shortest
    augmenting path form of the Hungarian algorithm. Index 0 represents the
    free end of the alternating path, so both potentials are one-based.
    """
    if cost.ndim != 2 or cost.shape[0] != cost.shape[1] or np.isnan(cost).any():
        raise ValueError("Expected a square matrix of costs")
    n = len(cost)
    row = np.zeros(n + 1, dtype=int)
    previous = np.zeros_like(row)
    left = np.zeros(n + 1)
    right = np.zeros(n + 1)
    for slot in range(1, n + 1):
        row[0] = slot
        visited = np.zeros(n + 1, dtype=bool)
        best = np.full(n + 1, np.inf)
        column = 0
        while row[column]:
            visited[column] = True
            i = row[column]
            for j in range(1, n + 1):
                if visited[j]:
                    continue
                reduced = cost[i - 1, j - 1] - left[i] - right[j]
                if reduced < best[j]:
                    best[j] = reduced
                    previous[j] = column
            column = int(np.argmin(np.where(visited, np.inf, best)))
            step = best[column]
            if not np.isfinite(step):
                raise ValueError("No complete region assignment")
            left[row[visited]] += step
            right[visited] -= step
            best[~visited] -= step
        while column:
            row[column] = row[previous[column]]
            column = previous[column]
    return np.argsort(row[1:])


def _candidate(char, slot, part, frame, mask, expected, skeleton=None):
    """Measure positional error in em units and local shape in the region's box."""
    distance = np.linalg.norm(frame.mean(0) - expected.mean(0)) / 1024
    if distance > 0.58:
        return None
    if skeleton is None:
        key = (seq(char)[slot],)
        (error, source, index), original = pick(key, frame, mask, set(), char, slots=[slot])
        contours, base, _ = donor(source, index, 1)
        prior = Polygon(fit(contours[0][0][0], base, frame))
        guide = fit(np.asarray(glyph(source)["medians"][index]), base, frame)
        record = describe_match([slot], frame, error, source, index, original, {})
    else:
        prior, guide, record = skeleton_reference(skeleton, frame, slot)
        base = expected + [[-1, -1], [1, 1]]
        error = record["score"]
    if not solid(prior):
        return None
    ratio = (base[1] - base[0]) / (frame[1] - frame[0])
    extent = np.linalg.norm(np.diff(frame, axis=0) - np.diff(expected, axis=0)) / 1024
    overlap = prior.intersection(part).area / prior.union(part).area
    penalty = 1.15 * distance + 0.35 * extent + 0.16 * abs(np.log(ratio[0] / ratio[1]))
    cost = error + 0.65 * (1 - overlap) + penalty
    return cost, prior, guide, record


def pair_regions(char, parts, edges, faces):
    """Use only compatible donors and return one whole mesh result."""
    lib = active_library()
    ink = lib.ink(char).shape
    guides = [np.asarray(a["points"], float) for a in lib.structures[char]]
    if not guides or len(guides) != len(parts):
        raise ValueError("Different numbers of guides and regions")
    masks = [region_mask(p) for p in parts]
    boxes = [np.asarray(p.bounds).reshape(2, 2) for p in parts]
    costs = np.full((len(guides), len(parts)), np.inf)
    matches = {}
    for slots, columns in operand_blocks(
        char, lib.structures[char], lib.catalog["models"], ink, parts
    ):
        frame = box(np.vstack([guides[i] for i in slots]))
        target = box(np.vstack([boxes[j] for j in columns]))
        for i in slots:
            expected = box(fit(guides[i], frame, target))
            skeleton = None if choices((seq(char)[i],), char, [i]) else guides[i]
            for j in sorted(columns):
                part = parts[j]
                try:
                    option = _candidate(char, i, part, boxes[j], masks[j], expected, skeleton)
                except ValueError:
                    continue
                if option:
                    cost, *match = option
                    costs[i, j] = cost
                    matches[i, j] = match
    order = assignment(costs)
    priors, lines, chosen = map(
        list, zip(*(matches[i, j] for i, j in enumerate(order)), strict=True)
    )
    return [parts[j] for j in order], priors, lines, chosen, edges, faces, ink
