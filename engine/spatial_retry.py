"""Rebuild failed transfers from spatially coherent runs and native ink cells."""

from itertools import groupby, pairwise

import numpy as np
from shapely.geometry import LineString, Point
from shapely.ops import split, unary_union

from engine.joint_seam import solid


def compatible(expected, actual):
    """Reject clear inversions of separated strokes, allowing interleaving."""
    if len(expected) < 2:
        return True

    def offsets(lines):
        pts = np.vstack(lines)
        span = np.maximum(np.ptp(pts, axis=0), 1)
        centers = np.array([(p.max(0) + p.min(0)) / 2 for p in lines])
        return (centers[:, None] - centers[None, :]) / span

    a, b = offsets(expected), offsets(actual)
    return not np.any((a > 0.28) & (b < -0.15))


def runs(ids, atoms):
    # Splitting at a gap separates an enclosing stroke from its later legs.
    for _, group in groupby(enumerate(ids), lambda pair: pair[1] - pair[0]):
        slots = [j for _, j in group]
        paths = [atoms[j]["path"] for j in slots]
        depth = 0
        while (
            all(len(p) > depth for p in paths) and len({p[depth] for p in paths}) == 1
        ):
            depth += 1
        if all(len(p) > depth and "[" in p[depth] for p in paths):
            yield from (
                list(g)
                for _, g in groupby(slots, lambda j, d=depth: atoms[j]["path"][d])
            )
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
            key = lambda j, d=depth: tuple(atoms[j]["path"][: d + 1])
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
        for low, l, r in lines:
            if not (20 < y - low < 42 and min(z, r) - max(x, l) > 48):
                continue
            if not ink.covers(Point((min(z, r) + max(x, l)) / 2, (y + low) / 2)):
                continue
            left, right = min(x, l), max(z, r)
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
    enclosed = any(
        max(m["slots"]) - min(m["slots"]) + 1 != len(m["slots"]) for m in matches
    )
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
                                min(55, 0.14 * (top - bottom))
                                if len(group) > len(bars)
                                else 0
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
                        if rails.count(x) >= 3 and sum(l < x < r for l, r in gaps) >= 3
                    ]
                    pairs = [(x, z) for x in stems for z in stems if 40 < z - x < 85]
                    if len(pairs) == 1:
                        x, z = pairs[0]
                        b = np.array(
                            [[x, lo[1]], [z, max(y for y, _, _ in available) - 42]]
                        )
                elif len(group) > 1 and enclosed:
                    b = xy.copy()
                elif len(group) > 1:
                    b = np.array([lo, hi])
                yield group, b, m


def placements(k, matches, ink, broken):
    import transfer as t

    atoms = t.structures[k]
    matches = sorted(matches, key=lambda m: m["slots"][0])
    grouped = list(local_boxes(atoms, matches, ink, broken))
    if not grouped or any(np.any(b[1] <= b[0]) for _, b, _ in grouped):
        return
    target = t.seq(k)
    for policy in ("context", "prior", "independent"):
        previous = None
        selected = []
        for ids, b, m in grouped:
            key = tuple(target[j] for j in ids)
            expected = [np.asarray(atoms[j]["points"]) for j in ids]
            prior = (m["char"], m["source"] - 1 + m["slots"].index(ids[0] + 1))
            pool = t.choices(key, k, ids)
            exact = list(t.eligible(t.sources.get(key, ()), k, ids))
            continuous = []
            if previous is not None and previous["slots"][-1] == ids[0]:
                continuous = [
                    (previous["char"], previous["source"] - 1 + len(previous["slots"]))
                ]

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
            choices = (
                ([prior] if policy == "prior" or not exact else []) + exact[:40] + pool
            )
            for c, i in dict.fromkeys(choices):
                if c == "骨架" or c == k or t.positions.conflicts(k, ids, c, i):
                    continue
                actual = [
                    np.asarray(g) for g in t.glyph(c)["medians"][i : i + len(ids)]
                ]
                if len(actual) != len(ids) or not compatible(expected, actual):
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
            if sorted(j for m in selected for j in m["slots"]) == list(
                range(1, len(atoms) + 1)
            ):
                yield sorted(selected, key=lambda m: m["slots"][0])


def partitions(owner, guide, faces):
    """Separate a connected lobe on an existing seam or a new concavity chord."""
    from shapely.geometry.polygon import orient

    for cell in faces:
        if cell.area < 100 or not owner.covers(cell) or not guide.intersects(cell):
            continue
        rest = owner.difference(cell)
        if solid(rest) and solid(cell):
            yield cell, rest, None

    ring = orient(owner, sign=1).exterior
    pts = np.asarray(ring.coords)[:-1]
    incoming = pts - np.roll(pts, 1, axis=0)
    outgoing = np.roll(incoming, -1, axis=0)
    cross = incoming[:, 0] * outgoing[:, 1] - incoming[:, 1] * outgoing[:, 0]
    turn = np.arctan2(cross, (incoming * outgoing).sum(axis=1))
    corners = sorted(pts[turn < -0.38], key=lambda p: guide.distance(Point(p)))
    for a in corners[:5]:
        if guide.distance(Point(a)) > 100:
            break
        distances = np.linalg.norm(pts - a, axis=1)
        # A bevel across the root, never a cut through the opposite tip.
        for b in pts[(distances > 12) & (distances < 125)][:: max(1, len(pts) // 150)]:
            bridge = LineString([a, b])
            if (
                not owner.contains(bridge)
                or owner.boundary.intersection(bridge).length > 0.001
            ):
                continue
            pieces = split(owner, bridge).geoms
            if len(pieces) == 2 and all(solid(p) for p in pieces):
                yield pieces[0], pieces[1], tuple(map(tuple, [a, b]))


def fill_missing(result):
    """Keep the best connected joint assignments. Never clone a claimed cell."""
    parts, priors, guides, matches, edges, faces, ink = result
    missing = [j for j, p in enumerate(parts) if p.is_empty]
    if not missing or len(missing) > 3:
        return
    beam = [(0.0, parts, edges)]
    for j in missing:
        if len(guides[j]) < 2 or not solid(priors[j]):
            return
        guide = LineString(guides[j])
        if guide.length < 20:
            return
        candidates = []
        for cost, current, seams in beam:
            for i, owner in enumerate(current):
                if not solid(owner) or not solid(priors[i]) or len(guides[i]) < 2:
                    continue
                if guide.intersection(owner).length < 0.55 * guide.length:
                    continue
                main = LineString(guides[i])
                if main.length < 20:
                    continue
                for a, b, bridge in partitions(owner, guide, faces):
                    for piece, rest in ((a, b), (b, a)):
                        if min(piece.area, rest.area) < 100:
                            continue
                        loss = 0
                        for cell, axis, prior in (
                            (piece, guide, priors[j]),
                            (rest, main, priors[i]),
                        ):
                            coverage = cell.intersection(axis).length / axis.length
                            overlap = (
                                cell.intersection(prior).area / cell.union(prior).area
                            )
                            if coverage < 0.55 or overlap < 0.28:
                                break
                            loss += 2 - coverage - overlap
                        else:
                            trial = list(current)
                            trial[j], trial[i] = piece, rest
                            updated = dict(seams)
                            if bridge:
                                updated[tuple(sorted(bridge))] = "local-join"
                            candidates.append((cost + loss, trial, updated))
        beam = sorted(candidates, key=lambda x: x[0])[:4]
        if not beam:
            return
    for _, trial, seams in beam:
        if (
            all(map(solid, trial))
            and unary_union(trial).symmetric_difference(ink).area <= 0.001
        ):
            yield trial, priors, guides, matches, seams, faces, ink
