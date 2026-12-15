"""Keep a shared 竖 / 横折 seam attached to the same outline branches."""

from collections import defaultdict

import numpy as np
from shapely.geometry import LineString


def adjacency(loops):
    graph = defaultdict(set)
    for _, _, lines, _ in loops:
        for a, b in lines:
            graph[tuple(a)].add(tuple(b))
            graph[tuple(b)].add(tuple(a))
    return graph


def shoulders(stem, fold, shared=False):
    # Font coordinates increase upwards. At the inner corner the stem
    # continues downwards. At the outer one it slopes back to its left edge.
    def down(p):
        return any(abs(x - p[0]) < 1 and y < p[1] - 20 for x, y in stem[p])

    right = [
        p
        for p, neighbors in fold.items()
        if p in stem and any(x > p[0] + 20 and abs(y - p[1]) < 1 for x, y in neighbors)
    ]
    for inner in right:
        if not down(inner):
            continue
        for outer in right:
            if shared and (outer not in stem[inner] or outer not in fold[inner]):
                continue
            if not (
                -5 <= outer[0] - inner[0] <= 20 and 18 <= outer[1] - inner[1] <= 48
            ):
                continue
            if any(
                32 <= outer[0] - p[0] <= 110 and 10 <= p[1] - outer[1] <= 80 and down(p)
                for p in stem[outer]
            ):
                yield np.array([inner, outer])


def match_shoulder(projected, targets, ink):
    nearby = []
    for pair in targets:
        if np.linalg.norm(pair - projected, axis=1).max() > 50:
            continue
        bridge = LineString(pair)
        if ink.covers(bridge) and ink.boundary.distance(bridge.centroid) > 3:
            nearby.append(pair)
    return nearby[0] if len(nearby) == 1 else None
