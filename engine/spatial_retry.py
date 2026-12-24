"""Rebuild failed transfers from spatially coherent runs and native ink cells."""

from itertools import groupby, pairwise

import numpy as np
from shapely.geometry import LineString, Point
from shapely.ops import split, unary_union

from engine.joint_seam import solid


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
    inverted = (
        (((a > 0.28) & (b < -0.15)) | ((a > 0.10) & (b < -0.35))) & lane & other_lane
    )
    return not (
        np.any(inverted) or np.any(inner & other_outer) or np.any(other_inner & outer)
    )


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
    import transfer as t

    atoms = t.structures[k]
    matches = sorted(matches, key=lambda m: m["slots"][0])
    rebuilt = list(regroup(atoms, matches, broken))
    if len(rebuilt) < len(matches):
        yield from fit_groups(
            t, k, atoms, matches, local_boxes(atoms, rebuilt, ink, broken)
        )
    yield from fit_groups(
        t, k, atoms, matches, local_boxes(atoms, matches, ink, broken)
    )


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
                if not exact:
                    pool.sort(key=context)
            choices = (
                ([prior] if prior and (policy == "prior" or not exact) else [])
                + exact[:40]
                + pool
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


def body_anchors(options):
    """Reserve one distinct body cell per stroke by augmenting paths."""
    owner = {}

    def reserve(j, seen):
        for cell in options[j]:
            if cell in seen:
                continue
            seen.add(cell)
            if cell not in owner or reserve(owner[cell], seen):
                owner[cell] = j
                return True
        return False

    for j in sorted(options, key=lambda j: (len(options[j]), j)):
        if not reserve(j, set()):
            return None
    return owner


def redistribute(result):
    """Reassign connected faces jointly, locking all pre-existing shared cells."""
    import shapely as sh

    parts, priors, guides, matches, edges, faces, ink = result
    if not faces or len(faces) < len(parts) or any(len(g) < 2 for g in guides):
        return
    axes = [LineString(g) for g in guides]
    if any(a.length < 20 for a in axes) or any(p.is_empty for p in priors):
        return
    cells = np.asarray(faces)[:, None]
    area = sh.area(cells)
    if (area <= 0).any():
        return
    old = sh.area(sh.intersection(cells, parts)) / area
    # Refinement may already have cut through the original partition.
    if ((old > 1e-6) & (old < 1 - 1e-6)).any():
        return
    owners = old > 0.5
    locked = owners.sum(axis=1) > 1
    support = sh.area(sh.intersection(cells, priors)) / area
    extent = sh.length(sh.intersection(cells, axes)) / sh.length(axes)
    weight = extent + support * area / sh.area(priors)
    options = {}
    for j in range(len(parts)):
        choices = np.flatnonzero(
            ~locked
            & (support[:, j] >= 0.28)
            & (extent[:, j] >= 0.04)
            & (area[:, 0] >= 100)
        )
        options[j] = sorted(choices, key=lambda i: -weight[i, j])
    anchors = body_anchors(options)
    if anchors is None:
        return
    for i, j in anchors.items():
        owners[i] = False
        owners[i, j] = True
    for i in np.flatnonzero(~locked):
        if i not in anchors and extent[i].max() > 0.05:
            j = int(weight[i].argmax())
            if support[i, j] >= 0.45:
                owners[i] = False
                owners[i, j] = True
    trial = [unary_union(cells[owners[:, j], 0]) for j in range(len(parts))]
    if not all(map(solid, trial)):
        return
    for cell, axis, prior in zip(trial, axes, priors, strict=True):
        if (
            cell.intersection(axis).length < 0.55 * axis.length
            or cell.intersection(prior).area < 0.28 * cell.union(prior).area
        ):
            return
    if unary_union(trial).symmetric_difference(ink).area <= 0.001:
        yield trial, priors, guides, matches, edges, faces, ink


def fill_missing(result):
    """Keep the best connected joint assignments. Never clone a claimed cell."""
    parts, priors, guides, matches, edges, faces, ink = result
    missing = [j for j, p in enumerate(parts) if p.is_empty]
    if any(not solid(p) for p in parts):
        yield from redistribute(result)
    if not missing:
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


def counter_frames(ink):
    """Build one native box per vertically stacked run of rectangular counters."""
    from shapely.geometry import Polygon

    frames = []
    for piece in getattr(ink, "geoms", [ink]):
        if piece.geom_type != "Polygon":
            continue
        holes = []
        for ring in piece.interiors:
            h = np.asarray(ring.bounds).reshape(2, 2)
            size = h[1] - h[0]
            if size.min() >= 24 and Polygon(ring).area >= 0.94 * np.prod(size):
                holes.append(h)
        stacks = []
        for h in sorted(holes, key=lambda b: -b[1, 1]):
            above = [
                row
                for row in stacks
                if 18 <= row[-1][0, 1] - h[1, 1] <= 45
                and np.max(abs(row[-1][:, 0] - h[:, 0])) < 8
            ]
            if len(above) == 1:
                above[0].append(h)
            else:
                stacks.append([h])
        for row in stacks:
            window = np.array([row[-1][0], row[0][1]])
            outer = np.asarray(piece.bounds).reshape(2, 2)
            pad = (outer - window) * [[-1], [1]]
            isolated = (
                len(row) == len(piece.interiors)
                and np.all(pad >= [[28, 16], [30, 18]])
                and np.all(pad <= [[95, 100], [155, 112]])
            )
            frames.append(
                (len(row), window, outer if isolated else None, row[0][:, 1].mean())
            )
    for count, h, outer, mid in frames:
        center = h.mean(0)
        siblings = [
            box - w.mean(0)
            for n, w, box, _ in frames
            if n == count
            and box is not None
            and np.max(abs(w[:, 1] - h[:, 1])) < 6
            and abs(np.diff(w[:, 0]).item() / np.diff(h[:, 0]).item() - 1) < 0.22
        ]
        if siblings:
            yield count, h, center + np.median(siblings, axis=0)
        else:
            # For attached frames require vertical rails on both sides.
            l, b = h[0]
            r, t = h[1]
            line = LineString([(l - 110, mid), (r + 110, mid)])
            cross = ink.intersection(line)
            runs = [
                p.bounds
                for p in getattr(cross, "geoms", [cross])
                if p.geom_type == "LineString"
            ]
            left = [x for x, _, z, _ in runs if abs(z - l) < 4 and 32 <= l - x <= 88]
            right = [z for x, _, z, _ in runs if abs(x - r) < 4 and 32 <= z - r <= 88]
            if len(left) == len(right) == 1:
                yield count, h, np.array([[left[0], b - 65], [right[0] + 30, t + 58]])


def frame_slots(atoms):
    """Find a stem and a returning fold joined by one or more spanning bars."""
    for i, atom in enumerate(atoms[:-2]):
        if atom["feature"] != "竖" or atoms[i + 1]["feature"] != "横折":
            continue
        top, foot = np.asarray(atom["points"])[[0, -1]]
        inner, right = np.asarray(atoms[i + 1]["points"])[[0, -1]]
        width = right[0] - top[0]
        height = top[1] - foot[1]
        if min(width, height) <= 0 or np.linalg.norm(top - inner) > 0.15 * min(
            width, height
        ):
            continue
        previous = top[1]
        for j in range(i + 2, len(atoms)):
            if atoms[j]["feature"] != "横":
                break
            a, b = np.asarray(atoms[j]["points"])[[0, -1]]
            if (
                max(abs(a[0] - foot[0]), abs(b[0] - right[0])) > 0.18 * width
                or a[1] >= previous
            ):
                break
            previous = a[1]
            if abs(a[1] - foot[1]) <= height * 0.12:
                yield tuple(range(i, j + 1))
                break


def match_counters(atoms, ink, priors):
    targets = list(counter_frames(ink))
    proposals = []
    for slots in frame_slots(atoms):
        pts = np.asarray([priors[j].bounds for j in slots])
        lo, hi = pts[:, :2].min(0), pts[:, 2:].max(0)
        for order, (n, h, outer) in enumerate(targets):
            if n != len(slots) - 2:
                continue
            size = outer[1] - outer[0]
            ratio = (hi - lo) / size
            delta = abs((lo + hi) / 2 - outer.mean(0)) / size
            if np.all((ratio > 0.42) & (ratio < 2.2)) and max(delta) < 0.83:
                cost = np.linalg.norm(delta) + 0.18 * np.linalg.norm(np.log(ratio))
                proposals.append((float(cost), slots, order))
    taken = set()
    picked = {}
    for cost, slots, j in sorted(proposals):
        if j in taken or slots in picked:
            continue
        if any(
            ((a == slots) != (b == j)) and abs(c - cost) < 0.07 for c, a, b in proposals
        ):
            continue
        picked[slots] = targets[j][2]
        taken.add(j)
    return picked


def counter_plan(k, result):
    """Reproject donor subspans using native windows, preserving donor identity."""
    import transfer as t

    _parts, priors, guides, matches, _, _, ink = result
    frames = match_counters(t.structures[k], ink, priors)
    if not frames:
        return
    plan = []
    touched = set()
    for m in matches:
        ids = [i - 1 for i in m["slots"]]
        groups = [key for key in frames if set(key) <= set(ids)]
        if not groups or m.get("anchors") or m["char"] == "骨架":
            plan.append(m.copy())
            continue
        parent = t.donor(m["char"], m["source"] - 1, len(ids))[1]
        labels = {j: key for key in groups for j in key}
        start = 0
        for label, it in groupby(ids, labels.get):
            group = list(it)
            source = m["source"] + start
            if not t.permitted(k, group, m["char"], source - 1):
                return
            start += len(group)
            if label is None:
                sub = t.donor(m["char"], source - 1, len(group))[1]
                bounds = t.fit(sub, parent, np.asarray(m["bounds"]))
            else:
                bounds = frames[label]
                touched.update(group)
            plan.append(
                {
                    "slots": [j + 1 for j in group],
                    "source": source,
                    "char": m["char"],
                    "score": m["score"],
                    "bounds": bounds.tolist(),
                }
            )
    if not touched:
        return
    active = {key: frame for key, frame in frames.items() if set(key) <= touched}
    touched.update(extend_approach(plan, active, t.structures[k], ink, guides))
    return plan, touched


def contact_tips(ink):
    """Narrow neck between two concave corners on a single outside boundary."""
    from shapely.geometry.polygon import orient

    for p in getattr(ink, "geoms", [ink]):
        if p.geom_type != "Polygon":
            continue
        v = np.asarray(orient(p.simplify(0.35), sign=1).exterior.coords)[:-1]
        incoming = v - np.roll(v, 1, axis=0)
        outgoing = np.roll(v, -1, axis=0) - v
        turn = np.arctan2(
            incoming[:, 0] * outgoing[:, 1] - incoming[:, 1] * outgoing[:, 0],
            (incoming * outgoing).sum(axis=1),
        )
        corners = v[turn < -1.2]
        for j, a in enumerate(corners):
            for b in corners[j + 1 :]:
                if 4 < np.linalg.norm(a - b) < 22 and p.contains(LineString([a, b])):
                    yield np.minimum(a, b)


def extend_approach(plan, frames, atoms, ink, guides):
    """Locate an exposed diagonal tip just upstream of an attached frame."""
    tips = list(contact_tips(ink))
    if not tips:
        return
    for m in plan:
        if m.get("anchors") or m["char"] == "骨架":
            continue
        slots = [i - 1 for i in m["slots"]]
        if any(set(slots).intersection(ids) for ids in frames):
            continue
        b = np.array(m["bounds"], float)
        options = []
        for i in slots:
            if atoms[i]["feature"] != "撇" or len(guides[i]) < 2:
                continue
            g = np.asarray(guides[i])
            direction = g[-1] - g[-2]
            length = np.linalg.norm(direction)
            if length < 1 or max(direction) >= 0:
                continue
            for pt in tips:
                d = pt - g[-1]
                distance = np.linalg.norm(d)
                if not 10 < distance < 110 or direction @ d < 0.94 * length * distance:
                    continue
                if not np.all((b[0] - pt > 0) & (b[0] - pt < 0.24 * (b[1] - b[0]))):
                    continue
                for box in frames.values():
                    size = box[1] - box[0]
                    delta = (box[0, 0] - pt[0], box[1, 1] - pt[1])
                    if 0 < delta[0] < 0.42 * size[0] and 0 < delta[1] < 0.23 * size[1]:
                        options.append(pt)
        if len(options) == 1:
            m["bounds"] = [options[0].tolist(), b[1].tolist()]
            yield from slots
