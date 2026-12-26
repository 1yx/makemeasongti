"""Preserve spatial relations when fitting a group of donor strokes to the ink."""

from itertools import groupby, pairwise

import numpy as np
from shapely.geometry import Point

from songti.cut.library import active_library


def envelopes(lines):
    """Median bounds, with the same y-up orientation in both coordinate systems."""
    boxes = []
    for line in lines:
        points = np.asarray(line, dtype=float)
        if (
            points.ndim != 2
            or points.shape[1] != 2
            or not len(points)
            or not np.isfinite(points).all()
        ):
            return None
        lo, hi = points.min(0), points.max(0)
        # Diagonal strokes can span both axes without forming a frame.
        unit = (points - lo) / np.maximum(hi - lo, 1e-6)
        near = unit[np.all(np.abs(unit - 0.5) > 0.27, axis=1)]
        corners = set((2 * (near[:, 0] > 0.5) + (near[:, 1] > 0.5)).tolist())
        frame = float(len(corners) >= 3)
        boxes.append([lo, hi, [frame, frame]])
    return np.asarray(boxes)


def relations(boxes):
    lo, hi = boxes[:, 0], boxes[:, 1]
    span = hi.max(0) - lo.min(0)
    # Do not amplify subpixel drift on an almost flat axis.
    scale = np.maximum(span, max(1e-6, 0.15 * span.max()))
    centers = (lo + hi) / 2
    offsets = (centers[:, None] - centers[None, :]) / scale
    # For example, a left radical's terminal and a right radical's
    # middle bar need not agree vertically. Require a common lane.
    extent = (hi - lo) / scale
    gap = np.abs(offsets) - (extent[:, None] + extent[None, :]) / 2
    lane = gap[:, :, ::-1] < 0.04
    # A projecting tip alone does not undo containment. Require either
    # a gap on one axis or the two spans to exchange roles.
    clearance = extent[:, None] / 2 - np.abs(offsets)
    inside = (clearance - extent[None, :] / 2).min(axis=2) > 0.06
    inside &= boxes[:, 2, 0, None].astype(bool)
    beyond = (extent[None, :] - extent[:, None]) / 2 - np.abs(offsets)
    outside = (gap.max(axis=2) > 0.12) | (beyond.max(axis=2) > 0.16)
    return offsets, lane, inside, outside


def consistent(target, source):
    a, lane, inner, outer = target
    b, other_lane, other_inner, other_outer = source
    inverted = (((a > 0.28) & (b < -0.15)) | ((a > 0.10) & (b < -0.35))) & lane & other_lane
    return not (np.any(inverted) or np.any(inner & other_outer) or np.any(other_inner & outer))


def compatible(expected, actual):
    if len(expected) != len(actual):
        return False
    if len(expected) < 2:
        return True
    a, b = envelopes(expected), envelopes(actual)
    return a is not None and b is not None and consistent(relations(a), relations(b))


def runs(ids, atoms):
    # Splitting at a gap separates an enclosing stroke from its later legs.
    for _, group in groupby(enumerate(ids), lambda pair: pair[1] - pair[0]):
        slots = [j for _, j in group]
        paths = [atoms[j]["path"] for j in slots]
        depth = 0
        while all(len(p) > depth for p in paths) and len({p[depth] for p in paths}) == 1:
            depth += 1
        if all(len(p) > depth and "[" in p[depth] for p in paths):
            yield from (list(g) for _, g in groupby(slots, lambda j, d=depth: atoms[j]["path"][d]))
        elif len({p[depth] for p in paths if len(p) > depth}) < 2 and not (
            len(slots) > 1
            and len(paths[0]) > depth
            and len(paths[-1]) > depth
            and any(len(p) == depth for p in paths)
        ):
            yield slots
        else:
            # A crossing stem often belongs to a different path than the
            # rows it crosses. Fit its full extent separately.
            def key(j, d=depth):
                return tuple(atoms[j]["path"][: d + 1])

            yield from (list(g) for _, g in groupby(slots, key))


def bands(ink):
    """Pair opposite horizontal edges; merge fragments interrupted by a stem."""
    lines = []
    for part in getattr(ink, "geoms", [ink]):
        for ring in [part.exterior, *part.interiors]:
            pts = np.asarray(ring.coords)
            for a, b in pairwise(pts):
                if abs(a[1] - b[1]) < 0.1 and abs(a[0] - b[0]) > 56:
                    lines.append((a[1], min(a[0], b[0]), max(a[0], b[0])))
    rows = []
    for y, x, z in sorted(lines, reverse=True):
        for low, left_side, r in lines:
            if not (20 < y - low < 42 and min(z, r) - max(x, left_side) > 48):
                continue
            if not ink.covers(Point((min(z, r) + max(x, left_side)) / 2, (y + low) / 2)):
                continue
            left, right = min(x, left_side), max(z, r)
            # A serif or a crossing can interrupt just one edge.
            for level, a, b in lines:
                if level in (y, low) and a <= right + 85 and b >= left - 85:
                    left, right = min(left, a), max(right, b)
            if rows and abs(rows[-1][0] - y) < 1 and rows[-1][1] - right < 95:
                rows[-1] = y, min(left, rows[-1][1]), max(right, rows[-1][2])
            else:
                rows.append((y, left, right))
    return sorted(rows, key=lambda r: (-round(r[0]), r[1]))


def local_boxes(atoms, matches, ink, broken):
    """Anchor horizontal runs by row order within their direct operand."""
    rows = bands(ink)
    enclosed = any(max(m["slots"]) - min(m["slots"]) + 1 != len(m["slots"]) for m in matches)
    for _, section in groupby(
        matches, lambda m: None if enclosed else atoms[m["slots"][0] - 1]["path"][0]
    ):
        section = list(section)
        ids = sorted(j - 1 for m in section for j in m["slots"])
        if not broken.intersection(ids):
            continue
        frames = np.array([m["bounds"] for m in section])
        lo, hi = frames[:, 0].min(0), frames[:, 1].max(0)
        # Use the outer native extrema when the fitted frame is close.
        xy = np.array(ink.bounds).reshape(2, 2)
        lo = np.where(lo - xy[0] < 125, xy[0], lo)
        hi = np.where(xy[1] - hi < 125, xy[1], hi)
        available = [
            (y, x, z)
            for y, x, z in rows
            if lo[0] - 35 <= (x + z) / 2 <= hi[0] + 35 and lo[1] - 10 <= y <= hi[1] + 10
        ]
        slots = [i for i in ids if atoms[i]["feature"].startswith("横")]
        if not slots or len(slots) != len(available):
            continue
        # Side-by-side repeated operands read by column, not row.
        if len({round(r[0]) for r in available}) < len(available):
            middle = (lo[0] + hi[0]) / 2
            available.sort(
                key=lambda r: (
                    -1 if r[1] < middle < r[2] else int(r[1] > middle),
                    -r[0],
                )
            )
        levels = dict(zip(slots, available))
        for m in section:
            for group in runs([j - 1 for j in m["slots"]], atoms):
                bars = [levels[j] for j in group if j in levels]
                b = np.array(m["bounds"], float)
                if bars:
                    top = bars[0][0]
                    bottom = bars[-1][0] - 30
                    x = min(t[1] for t in bars)
                    z = max(t[2] for t in bars)
                    if len(group) == 1:
                        b = np.array([[x, bottom], [z, top + 65]])
                    elif len(bars) == 1:
                        b = np.array([lo, hi])
                        b[0, 0] = max(xy[0, 0], x - 0.17 * (z - x))
                    else:
                        if group[0] not in levels:
                            x -= 60
                            z += 64
                        elif atoms[group[0]]["feature"].startswith("横折"):
                            z = min(z + 90, hi[0] - 20)
                        if group[-1] not in levels or group[0] not in levels:
                            bottom = lo[1]
                        else:
                            bottom -= (
                                min(55, 0.14 * (top - bottom)) if len(group) > len(bars) else 0
                            )
                        b = np.array([[x, bottom], [z, top + 56]])
                elif len(group) == 1 and atoms[group[0]]["feature"] == "竖":
                    gaps = [(x, z) for _, x, z in available]
                    # The same two upright rails interrupt several rows.
                    rails = []
                    for p in getattr(ink, "geoms", [ink]):
                        for ring in [p.exterior, *p.interiors]:
                            pts = np.asarray(ring.coords)
                            for u, v in pairwise(pts):
                                if abs(u[0] - v[0]) < 0.1 and abs(u[1] - v[1]) > 35:
                                    rails.append(u[0])
                    stems = [
                        x
                        for x in set(rails)
                        if rails.count(x) >= 3
                        and sum(left_side < x < r for left_side, r in gaps) >= 3
                    ]
                    pairs = [(x, z) for x in stems for z in stems if 40 < z - x < 85]
                    if len(pairs) == 1:
                        x, z = pairs[0]
                        b = np.array([[x, lo[1]], [z, max(y for y, _, _ in available) - 42]])
                elif len(group) > 1 and enclosed:
                    b = xy.copy()
                elif len(group) > 1:
                    b = np.array([lo, hi])
                yield group, b, m


def regroup(atoms, matches, broken):
    """Recover common nested IDS frames lost to arbitrary subsequence boundaries."""

    def operand(m):
        paths = [atoms[i - 1]["path"] for i in m["slots"]]
        shared = []
        for head in zip(*paths):
            if len(set(head)) != 1 or "[" not in head[0]:
                break
            shared.append(head[0])
        return tuple(shared)

    for path, section in groupby(matches, operand):
        block = list(section)
        slots = [j for m in block for j in m["slots"]]
        if (
            not path
            or len(block) < 2
            or not broken.intersection(j - 1 for j in slots)
            or slots != list(range(slots[0], slots[-1] + 1))
        ):
            yield from block
            continue
        frames = np.asarray([m["bounds"] for m in block])
        # A virtual frame is never a donor. Search afresh for each child.
        yield {"slots": slots, "bounds": [frames[:, 0].min(0), frames[:, 1].max(0)]}


def placements(k, matches, ink, broken):
    from songti.cut.retrieval import transfer as t

    atoms = active_library().structures[k]
    matches = sorted(matches, key=lambda m: m["slots"][0])
    rebuilt = list(regroup(atoms, matches, broken))
    if len(rebuilt) < len(matches):
        yield from fit_groups(t, k, atoms, matches, local_boxes(atoms, rebuilt, ink, broken))
    yield from fit_groups(t, k, atoms, matches, local_boxes(atoms, matches, ink, broken))


def fit_groups(t, k, atoms, matches, groups):
    grouped = list(groups)
    if not grouped or any(np.any(b[1] <= b[0]) for _, b, _ in grouped):
        return
    target = t.seq(k)
    for policy in ("context", "prior", "independent"):
        previous = None
        selected = []
        for ids, b, m in grouped:
            key = tuple(target[j] for j in ids)
            prior = None
            if "char" in m:
                prior = (m["char"], m["source"] - 1 + m["slots"].index(ids[0] + 1))
            pool = t.choices(key, k, ids)
            exact = list(t.eligible(active_library().sources.get(key, ()), k, ids))
            continuous = []
            if previous is not None and previous["slots"][-1] == ids[0]:
                continuous = [(previous["char"], previous["source"] - 1 + len(previous["slots"]))]

            def context(pair, ids=ids, continuous=continuous, prior=prior):
                c, i = pair
                source = t.seq(c)
                left = ids[0] > 0 and i > 0 and source[i - 1] == target[ids[0] - 1]
                right = (
                    ids[-1] + 1 < len(target)
                    and i + len(ids) < len(source)
                    and source[i + len(ids)] == target[ids[-1] + 1]
                )
                return (pair not in continuous, -int(left) - int(right), pair != prior)

            if policy == "context":
                exact.sort(key=context)
                if not exact:
                    pool.sort(key=context)
            choices = (
                ([prior] if prior and (policy == "prior" or not exact) else []) + exact[:40] + pool
            )
            for c, i in dict.fromkeys(choices):
                if c == "骨架" or not t.permitted(k, ids, c, i):
                    continue
                selected.append(
                    {
                        "char": c,
                        "source": i + 1,
                        "slots": [j + 1 for j in ids],
                        "score": 1.0,
                        "bounds": b.tolist(),
                    }
                )
                previous = selected[-1]
                break
            else:
                break
        if len(selected) == len(grouped):
            changed = {j for m in selected for j in m["slots"]}
            selected.extend(m for m in matches if not changed.intersection(m["slots"]))
            if sorted(j for m in selected for j in m["slots"]) == list(range(1, len(atoms) + 1)):
                yield sorted(selected, key=lambda m: m["slots"][0])
