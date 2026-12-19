"""Combine independently cut regions only where their original ink agrees."""

from itertools import permutations

from shapely.ops import unary_union

from engine.joint_seam import solid


def groups(a, b):
    # Link slots which exchanged ink. A stroke may have several disconnected
    # changes, so connect by slot, not by connected components of the drawing.
    delta = {
        i: p.symmetric_difference(q)
        for i, (p, q) in enumerate(zip(a, b))
        if not p.equals(q)
    }
    while delta:
        i, p = delta.popitem()
        ids = {i}
        todo = [p]
        while todo:
            patch = todo.pop()
            for j in list(delta):
                if patch.intersection(delta[j]).area > 0.001:
                    ids.add(j)
                    todo.append(delta.pop(j))
        yield sorted(ids)


def merge(drafts):
    """Use complete stroke slots from each attempt. Recheck the combined glyph."""
    pool = list(drafts)
    seen = set()
    for a, b in permutations(pool, 2):
        ra, _, ga = a
        rb, _, gb = b
        if ra[-1] is not rb[-1] and not ra[-1].equals(rb[-1]):
            continue
        rows = ga["checks"]
        other = gb["checks"]
        take = []
        for ids in groups(ra[0], rb[0]):
            if (
                sum(bool(rows[i]["reason"]) - bool(other[i]["reason"]) for i in ids)
                <= 0
            ):
                continue
            if not all(solid(rb[0][i]) for i in ids):
                continue
            before, after = [unary_union([ps[i] for i in ids]) for ps in (ra[0], rb[0])]
            if before.symmetric_difference(after).area < 0.001:
                take.extend(ids)
        if not take or not any(
            r["reason"] and i not in take for i, r in enumerate(other)
        ):
            continue
        combined = tuple(
            [v if i in take else u for i, (u, v) in enumerate(zip(x, y))]
            for x, y in zip(ra[:4], rb[:4])
        )
        key = tuple(p.wkb for p in combined[0])
        if key in seen:
            continue
        seen.add(key)
        yield (
            (*combined, {}, [], ra[-1]),
            [
                {
                    "kind": "ownership",
                    "rule": "等墨区组合",
                    "strokes": sorted(i + 1 for i in take),
                }
            ],
        )
