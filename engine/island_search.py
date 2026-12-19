"""Reassign detached ink islands and connected fragments to missing stroke slots."""

from functools import lru_cache
from itertools import combinations

from shapely.ops import unary_union

from engine.joint_regions import polygons
from engine.joint_seam import solid
from engine.shape_guard import inspect_one


def candidates(k, parts, bad, names, banks):
    if not any(parts[i].geom_type == "MultiPolygon" for i in bad):
        return
    # Include repeated neighboring bars: their order may have shifted by one.
    slots = sorted(
        bad.union(
            i
            for i, n in enumerate(names)
            if n == "横" and any(abs(i - j) == 1 and names[j] == n for j in bad)
        )
    )
    if len(slots) > 10 or any(names[i] not in banks for i in slots):
        return
    pieces = [poly for i in slots for poly in polygons(parts[i])]
    if not len(slots) <= len(pieces) <= len(slots) + 4 or not all(map(solid, pieces)):
        return
    options = []
    for size in range(1, min(len(pieces) - len(slots) + 1, 4) + 1):
        for group in combinations(range(len(pieces)), size):
            if size > 1 and any(
                not any(i != j and pieces[i].intersects(pieces[j]) for j in group)
                for i in group
            ):
                continue
            p = (
                pieces[group[0]]
                if size == 1
                else unary_union([pieces[i] for i in group])
            )
            if solid(p):
                options.append((sum(1 << j for j in group), p))

    @lru_cache(None)
    def score(name, t):
        return inspect_one(name, options[t][1], banks, k).get("distance", 1)

    fits = {}
    for i in slots:
        fits[i] = [
            (t, mask, score(names[i], t))
            for t, (mask, p) in enumerate(options)
            if score(names[i], t) < 0.30
        ]
        if not fits[i]:
            return
    order = sorted(slots, key=lambda i: len(fits[i]))
    states = [(0, 0, {})]
    for i in order:
        next_states = []
        for cost, used, change in states:
            for t, mask, error in fits[i]:
                if mask & used:
                    continue
                p = options[t][1]
                if any(
                    names[i] == names[j]
                    and names[i] in ("点", "撇", "平撇", "横", "竖")
                    and slot_conflict(i, j, p, q, names, parts)
                    for j, q in change.items()
                ):
                    continue
                next_states.append((cost + error, used | mask, {**change, i: p}))
        states = sorted(next_states, key=lambda r: r[0])[:64]
    for _, used, change in states[:5]:
        if used == (1 << len(pieces)) - 1:
            ordered = dict(change)
            # An apparently good bar outside the broken group can occupy
            # the missing bar's slot. Include it in the complete recheck.
            bars = [
                i
                for i, n in enumerate(names)
                if n == "横" and solid(ordered.get(i, parts[i]))
            ]
            for i, j in combinations(bars, 2):
                if i not in ordered and j not in ordered:
                    continue
                p, q = ordered.get(i, parts[i]), ordered.get(j, parts[j])
                if reversed_pair(i, j, p, q):
                    ordered[i], ordered[j] = q, p
            for i in range(1, len(parts) - 1):
                if names[i - 1 : i + 2] != ["横", "点", "点"] or not {
                    i,
                    i + 1,
                }.intersection(ordered):
                    continue
                bar = ordered.get(i - 1, parts[i - 1])
                a, b = (ordered.get(t, parts[t]) for t in (i, i + 1))
                if (
                    b.intersects(bar)
                    and a.distance(bar) > 1
                    and b.centroid.y > a.centroid.y
                ):
                    ordered[i], ordered[i + 1] = b, a
            yield "分离墨区按笔形重排", ordered


def reversed_pair(i, j, p, q):
    if i > j:
        return reversed_pair(j, i, q, p)
    x, y, X, Y = p.bounds
    a, b, A, B = q.bounds
    # Disjoint rows run top to bottom. Overlapping columns on the same
    # row run left to right. Do not impose an order on nested strokes.
    if Y < b and (A < x or min(X, A) - max(x, a) > 0.55 * min(X - x, A - a)):
        return True
    return A < x and min(Y, B) - max(y, b) > 0.6 * min(Y - y, B - b)


def slot_conflict(i, j, p, q, names, parts):
    if i > j:
        return slot_conflict(j, i, q, p, names, parts)
    if names[j] == "竖" and j + 1 < len(parts) and names[j + 1].startswith("横折"):
        # A stem touching the start of the next fold is the frame's
        # left bank. An earlier stem may sit on top of the same fold.
        fold = parts[j + 1]
        if solid(fold):

            def frame_bank(stem):
                return (
                    stem.bounds[0] < fold.bounds[0]
                    and stem.bounds[1] < fold.centroid.y
                    and stem.boundary.intersection(fold.boundary).length > 15
                )

            if frame_bank(p) != frame_bank(q):
                return frame_bank(p)
    return reversed_pair(i, j, p, q)


def order_crossing(parts, names, ids):
    """Two short parallel stems crossing a shared roof precede the lower bar."""
    from engine.seam_review import through

    for j in ids:
        if j < 3 or names[j - 3 : j + 1] != ["横", "竖", "竖", "横"]:
            continue
        low, left, right, high = parts[j - 3 : j + 1]
        if not all(map(solid, (low, left, right, high))):
            continue
        if low.bounds[3] < high.bounds[1] and all(
            through(high, stem)
            and low.disjoint(stem)
            and low.bounds[0] < stem.centroid.x < low.bounds[2]
            for stem in (left, right)
        ):
            parts[j - 3], parts[j] = high, low
            return sorted(set(ids) | {j - 3})
    return ids
