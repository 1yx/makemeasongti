"""Recover reciprocal name mismatches without changing any outline."""

from collections import Counter
from itertools import combinations

from shape_guard import inspect_one


def isolated_swaps(names, polys, ink, checks, banks, target):
    if ink.geom_type != "MultiPolygon":
        return
    suspect = [
        i
        for i, row in enumerate(checks)
        if row["supported"]
        and row.get("distance", 0) > 0.38
        and polys[i].geom_type == "Polygon"
        and not polys[i].is_empty
    ]
    if len(suspect) < 2:
        return
    isolated = {
        i
        for i in suspect
        if any(polys[i].equals(g) for g in ink.geoms)
        and all(j == i or polys[i].disjoint(g) for j, g in enumerate(polys))
    }
    pairs = []
    for i, j in combinations(suspect, 2):
        if names[i] == names[j] or not isolated.intersection((i, j)):
            continue
        refs = [
            inspect_one(names[a], polys[b], banks, target) for a, b in ((i, j), (j, i))
        ]
        if all(r.get("samples", 0) >= 20 and r["distance"] < 0.1 for r in refs):
            pairs.append((i, j, refs))
    # A repeated stroke can be a good shape match at several positions.
    # Do not break such ties using stroke order.
    counts = Counter(i for a, b, _ in pairs for i in (a, b))
    for i, j, refs in pairs:
        if counts[i] == counts[j] == 1:
            yield i, j, refs
