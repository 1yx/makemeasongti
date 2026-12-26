"""Rebuild failed transfers from spatially coherent runs and native ink cells."""

from collections import Counter, defaultdict
from itertools import combinations, groupby, pairwise
from math import dist
from statistics import median

import numpy as np
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import polygonize, split, unary_union

from engine.contact_recut import corners_at_contact, neck
from engine.joint_seam import solid
from engine.seam_review import shared_edges, through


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


def neck_cells(owner, ink):
    """Candidate lobes bounded by real inward corners, including very short seams."""
    from shapely.geometry.polygon import orient

    if owner.geom_type == "MultiPolygon":
        for piece in owner.geoms:
            if solid(piece):
                yield piece, ()
        return
    if owner.geom_type != "Polygon" or len(owner.interiors) > 1:
        return
    poly = orient(owner.simplify(0.35), sign=1)
    boundary = ink.boundary

    def inward(ring):
        v = np.asarray(ring.coords)[:-1]
        u = v - np.roll(v, 1, axis=0)
        w = np.roll(u, -1, axis=0)
        turn = np.arctan2(u[:, 0] * w[:, 1] - u[:, 1] * w[:, 0], (u * w).sum(1))
        return [p for p in v[turn < -0.45] if boundary.distance(Point(p)) < 0.01]

    corners = inward(poly.exterior)
    if poly.interiors:
        # A single chord from the outer rim to a hole cannot disconnect it.
        # Pair the shortest supported joins at distinct inward corners.
        inside = inward(poly.interiors[0])
        joins = []
        for a in corners:
            for b in sorted(inside, key=lambda b: np.linalg.norm(a - b)):
                chord = LineString([a, b])
                if (
                    1 < chord.length <= 110
                    and owner.contains(chord)
                    and owner.boundary.intersection(chord).length < 0.001
                ):
                    joins.append(chord)
                    break
        for j, first in enumerate(joins):
            for second in joins[j + 1 :]:
                if first.intersects(second):
                    continue
                pair = [
                    p
                    for p in polygonize(unary_union([owner.boundary, first, second]))
                    if owner.contains(p.representative_point())
                ]
                if len(pair) == 2 and all(solid(p) and p.area >= 100 for p in pair):
                    for p in pair:
                        yield (
                            p,
                            tuple(
                                tuple(sorted(line.coords)) for line in [first, second]
                            ),
                        )
        return
    for j, a in enumerate(corners):
        for b in corners[j + 1 :]:
            width = np.linalg.norm(a - b)
            if not 1 < width <= 110:
                continue
            chord = LineString([a, b])
            if (
                not owner.contains(chord)
                or owner.boundary.intersection(chord).length > 0.001
            ):
                continue
            pair = split(owner, chord).geoms
            if len(pair) == 2 and all(solid(p) and p.area >= 100 for p in pair):
                for p in pair:
                    yield p, (tuple(sorted((tuple(a), tuple(b)))),)


def detached_claims(parts, priors, axes, ink, missing):
    """Fit an unclaimed native island only when location and shape agree uniquely."""
    from shapely.affinity import affine_transform

    islands = {p.bounds: p for p in getattr(ink, "geoms", ()) if solid(p)}
    for i, owner in enumerate(parts):
        if owner.geom_type != "MultiPolygon" or len(owner.geoms) != 2:
            continue
        for piece in owner.geoms:
            native = islands.get(piece.bounds)
            if (
                native is None
                or not native.equals(piece)
                or piece.intersects(axes[i])
                or piece.intersection(priors[i]).area > 0.05 * piece.area
            ):
                continue
            if any(
                k != i and p.intersection(piece).area > 0.001
                for k, p in enumerate(parts)
            ):
                continue
            v = np.asarray(piece.bounds).reshape(2, 2)
            size = v[1] - v[0]
            for j in missing:
                if not solid(priors[j]) or axes[j].length < 20:
                    continue
                u = np.asarray(priors[j].bounds).reshape(2, 2)
                delta = (v.mean(0) - u.mean(0)) / size
                scale = size / (u[1] - u[0])
                if (
                    np.linalg.norm(delta) > 0.85
                    or min(scale) < 0.5
                    or max(scale) > 2
                    or max(scale) / min(scale) > 1.4
                ):
                    continue
                transform = [scale[0], 0, 0, scale[1], *(v[0] - scale * u[0])]
                shape = affine_transform(priors[j], transform)
                line = affine_transform(axes[j], transform)
                if (
                    shape.intersection(piece).area >= 0.75 * shape.union(piece).area
                    and line.intersection(piece).length >= 0.9 * line.length
                ):
                    yield i, j, piece, shape, line


def recover_bodies(result):
    """Reserve distinct lobes for missing slots and keep the carrier's core intact."""
    parts, priors, guides, matches, edges, faces, ink = result
    missing = [j for j, p in enumerate(parts) if p.is_empty]
    if not missing:
        return result
    axes = [LineString(g) if len(g) >= 2 else LineString() for g in guides]

    def fit(j, p):
        if axes[j].length < 20 or not solid(priors[j]) or p.area < 100:
            return 0
        cover = axes[j].intersection(p).length / axes[j].length
        overlap = priors[j].intersection(p).area
        iou = overlap / (priors[j].area + p.area - overlap)
        return cover + iou if cover >= 0.60 and iou >= 0.30 else 0

    trial = list(parts)
    priors = list(priors)
    guides = list(guides)
    claims = list(detached_claims(parts, priors, axes, ink, missing))
    for i, j, piece, shape, line in claims:
        if sum(a == i or b == j for a, b, *_ in claims) != 1:
            continue
        core = parts[i].difference(piece)
        if solid(core) and fit(i, core):
            trial[i], trial[j] = core, piece
            priors[j] = shape
            guides[j] = np.asarray(line.coords)
    groups = {}
    for j in missing:
        if not trial[j].is_empty:
            continue
        if axes[j].length < 20:
            continue
        owners = [
            i
            for i, p in enumerate(parts)
            if not p.is_empty
            and p.intersection(axes[j]).length >= 0.60 * axes[j].length
        ]
        if len(owners) == 1:
            groups.setdefault(owners[0], []).append(j)
    seams = dict(edges)
    cells = list(faces)
    for i, slots in groups.items():
        owner = trial[i]
        if axes[i].length < 20:
            continue
        options = {}
        for piece, edge in neck_cells(owner, ink):
            if piece.intersection(axes[i]).length > 0.15 * axes[i].length:
                continue
            scores = sorted(((fit(j, piece), j) for j in slots), reverse=True)
            score, j = scores[0]
            if not score or (len(scores) > 1 and score - scores[1][0] < 0.1):
                continue
            if any(
                k != i and p.intersection(piece).area > 0.001
                for k, p in enumerate(parts)
                if not p.is_empty
            ):
                continue
            options.setdefault(j, []).append((score, piece, edge))
        # Competing cuts at the same root must not create overlapping claims.
        picks = {}
        for j, choices in options.items():
            choices.sort(key=lambda item: -item[0])
            if len(choices) == 1 or choices[0][0] - choices[1][0] > 0.05:
                picks[j] = choices[0]
            else:
                # Nearly coincident seams describe the same lobe. Prefer its
                # narrowest neck, never resolve two genuinely different claims.
                ties = [q for q in choices if choices[0][0] - q[0] <= 0.05]
                if all(
                    p.symmetric_difference(ties[0][1]).area < 0.04 * p.area
                    for _, p, _ in ties
                ):
                    picks[j] = min(
                        ties, key=lambda q: sum(LineString(e).length for e in q[2])
                    )
        if not picks:
            continue
        freed = unary_union([p for _, p, _ in picks.values()])
        if abs(freed.area - sum(p.area for _, p, _ in picks.values())) > 0.001:
            continue
        rest = owner.difference(freed)
        if not solid(rest) or not fit(i, rest):
            continue
        if not rest.union(freed).equals(owner):
            continue
        trial[i] = rest
        for j, (_, piece, edge) in picks.items():
            trial[j] = piece
            for segment in edge:
                seams[segment] = "native-neck"
            if edge:
                cells = [
                    q
                    for cell in cells
                    for q in (
                        split(cell, piece.boundary).geoms
                        if cell.intersects(piece)
                        else [cell]
                    )
                ]
    if not any(not trial[j].is_empty for j in missing):
        return result
    return trial, priors, guides, matches, seams, cells, ink


def best_window(goal, template, bounds, native, expected=None):
    """Search the normalized 128 px ink image at both donor and target scales."""
    import cv2 as cv

    size = bounds[1] - bounds[0]
    center = bounds.mean(0)
    if min(size) <= 0:
        return None
    dims = []
    for length, old in zip(native, size, strict=True):
        sizes = [
            old,
            *(length * f for f in (0.36, 0.48, 0.6, 0.72, 0.84, 0.96, 1.08)),
            *(old * f for f in (0.65, 0.85, 1.15, 1.4, 1.7)),
        ]
        dims.append(
            sorted(
                {
                    round(x)
                    for x in sizes
                    if max(7, 0.32 * old) < x <= min(127, 3.6 * old)
                }
            )
        )
    best = None
    for w in dims[0]:
        for h in dims[1]:
            tmp = cv.resize(template, (w, h), interpolation=cv.INTER_AREA)
            corr = cv.matchTemplate(goal, tmp, cv.TM_CCORR_NORMED)
            for d, n in enumerate((w, h)):
                pos = np.arange(129 - n) + n / 2
                penalty = 0.06 * ((pos - center[d]) / max(38, size[d])) ** 2
                if expected is not None:
                    penalty += 0.65 * ((pos - expected[d]) / max(15, size[d])) ** 2
                corr -= penalty if d == 0 else penalty[:, None]
            _, score, _, (x, y) = cv.minMaxLoc(corr)
            score -= 0.02 * np.sum(np.log([w, h] / size) ** 2)
            option = (score, (x, y, w, h))
            if best is None or option > best:
                best = option
    return best


def layout_axes(atoms, plan, models):
    """Return ordered IDS children represented by whole, non-straddling donor groups."""
    from os.path import commonprefix

    groups = {}
    for i, m in enumerate(plan):
        path = commonprefix([atoms[j - 1]["path"] for j in m["slots"]])
        for d, token in enumerate(path):
            if "[" not in token:
                continue
            parent, index = token[:-1].rsplit("[", 1)
            op = models.get(parent, {}).get("glyph", {}).get("operator")
            if op not in ("⿰", "⿲", "⿱", "⿳") or not index.isdigit():
                continue
            key = (*path[:d], parent)
            axis = int(op in ("⿱", "⿳"))
            children = groups.setdefault((key, axis), {})
            children.setdefault(int(index), []).append(i)
    for (_, axis), children in groups.items():
        if len(children) > 1:
            yield axis, [children[n] for n in sorted(children, reverse=bool(axis))]


def preserves_order(plan, axes):
    centers = np.array([m["bounds"] for m in plan]).mean(1)
    for axis, children in axes:
        for left, right in pairwise(children):
            if max(centers[left, axis]) >= min(centers[right, axis]):
                return False
    return True


def frame_from_window(window):
    x, y, w, h = window
    return (
        np.array([[x + 0.25, y + 0.25], [x + w - 0.25, y + h - 0.25]]) * 8 - [0, 110]
    ).tolist()


def joint_plans(k, result):
    """Search unclaimed ink first, then constrain nested chains to their sibling span."""
    import cv2 as cv
    import transfer as t

    ink = result[-1]
    matches = result[3]
    if len(matches) < 2:
        return
    axes = list(layout_axes(t.structures[k], matches, t.catalog["models"]))
    if not axes:
        return
    target = t.raster(
        [
            np.asarray(r.coords) + [0, 110]
            for p in getattr(ink, "geoms", [ink])
            if p.geom_type == "Polygon"
            for r in [p.exterior, *p.interiors]
        ]
    )
    goal = cv.GaussianBlur(
        cv.resize(target, (128, 128), interpolation=cv.INTER_AREA), (3, 3), 0.65
    )
    options = {}
    for i, m in enumerate(matches):
        if m.get("anchors") or m["char"] == "骨架" or len(m["slots"]) < 3:
            continue
        bounds = (np.asarray(m["bounds"]) + [0, 110]) / 8
        _, src, template = t.donor(m["char"], m["source"] - 1, len(m["slots"]))
        args = (template, bounds, (src[1] - src[0]) / 8)
        opt = best_window(goal, *args)
        if opt and opt[0] >= 0.60:
            options[i] = (opt, args)
    if not options:
        return
    remaining = goal.copy()
    plan = [m.copy() for m in matches]
    # Suppression affects localization only. Never erase real crossing ink.
    for rank, i in enumerate(
        sorted(options, key=lambda i: (-options[i][0][0], matches[i]["slots"][0]))
    ):
        first, args = options[i]
        score, window = best_window(remaining, *args) if rank else first
        if score < 0.55:
            continue
        x, y, w, h = window
        plan[i]["bounds"] = frame_from_window(window)
        tile = cv.resize(args[0], (w, h), interpolation=cv.INTER_AREA)
        sub = remaining[y : y + h, x : x + w]
        sub[:] = cv.subtract(sub, tile)
    if preserves_order(plan, axes):
        yield plan
    # Only align a complete chain against a single sibling on the other axis.
    adjusted = [m.copy() for m in plan]
    changed = False
    for parent, branches in axes:
        if len(branches) != 2:
            continue
        for group, peer in (branches, branches[::-1]):
            if len(peer) != 1 or len(group) < 2 or not all(i in options for i in group):
                continue
            dim = 1 - parent
            order = next(
                (
                    [v[0] for v in chain]
                    for axis, chain in axes
                    if axis == dim
                    and all(len(v) == 1 for v in chain)
                    and {v[0] for v in chain} == set(group)
                ),
                None,
            )
            if not order:
                continue
            low, high = np.array(plan[peer[0]]["bounds"])[:, dim]
            size = high - low
            ext = np.array([plan[i]["bounds"] for i in group])
            if size < 160 or (
                ext[:, 0, dim].min() > low - 0.2 * size
                and ext[:, 1, dim].max() < high + 0.2 * size
            ):
                continue
            replacements = {}
            for n, i in enumerate(order):
                center = ext.mean(axis=(0, 1))
                center[dim] = low + size * (n + 0.5) / len(group)
                score, window = best_window(
                    goal, *options[i][1], expected=(center + [0, 110]) / 8
                )
                if score < 0.55:
                    break
                replacements[i] = frame_from_window(window)
            if len(replacements) == len(group):
                for i, frame in replacements.items():
                    adjusted[i]["bounds"] = frame
                changed = True
    if changed and preserves_order(adjusted, axes):
        yield adjusted


def locked_crossing(a, b, ga, gb):
    """Keep through strokes intact, including ordinary four-arm intersections."""
    if not through(a, b):
        return False
    # A single connected intersection is never ours to reassign. Two tangled
    # guides alone are also insufficient: both bodies must be fragmented.
    overlap = a & b
    # A boundary-only contact may accompany disconnected polygonal ink.
    islands = [g for g in getattr(overlap, "geoms", [overlap]) if g.area > 1]
    if len(islands) < 2:
        return True
    for rest in (a - b, b - a):
        if sum(p.area > 1 for p in getattr(rest, "geoms", [rest])) < 3:
            return True
    if min(len(ga), len(gb)) < 2:
        return True
    hits = LineString(ga).intersection(LineString(gb))
    if hits.geom_type != "MultiPoint" or len(hits.geoms) != 2:
        return True
    # A folded stroke may legitimately cross another stroke twice.
    return unary_union(islands).covers(hits)


def junction_partitions(parts, guides, indices, cell):
    group = [parts[i] for i in indices]
    if not all(map(solid, group)) or any(
        locked_crossing(parts[i], parts[j], guides[i], guides[j])
        for i, j in combinations(indices, 2)
    ):
        return
    ink = unary_union(group)
    # Nearly coincident cut edges can enclose a zero-width sliver. Bound
    # the aggregate area, including long, extremely thin interior rings.
    if (
        ink.geom_type == "Polygon"
        and ink.interiors
        and sum(Polygon(r).area for r in ink.interiors) <= 1e-9
    ):
        ink = Polygon(ink.exterior)
    if not solid(ink):
        return
    width = median(2 * p.area / p.length for p in group)
    corners = list(corners_at_contact(ink, cell, cell, 2.65 * width))
    if not 3 <= len(corners) <= 8:
        return
    local = cell.buffer(5 * width)
    edges = []
    for a, b in combinations(corners, 2):
        if not 0.2 * width < dist(a, b) < 3.5 * width:
            continue
        line = LineString([a, b])
        if ink.contains(line):
            edges.append(line)
    # Short joins between concave corners preserve exposed terminals. Solve
    # every cut together: no pair can claim a face already given to another.
    plans = sorted(
        combinations(edges, len(group) - 1), key=lambda ls: sum(l.length for l in ls)
    )
    for lines in plans[:256]:
        if any(a.crosses(b) for a, b in combinations(lines, 2)):
            continue
        faces = list(polygonize(unary_union([ink.boundary, *lines])))
        if len(faces) != len(group) or not all(map(solid, faces)):
            continue
        proposal = list(parts)
        for i in indices:
            old = parts[i]
            candidates = [
                f
                for f in faces
                if f.area > 0.55 * old.area
                and old.intersection(f).area > 0.55 * max(old.area, f.area)
            ]
            if len(candidates) != 1:
                break
            proposal[i] = candidates[0]
            faces.remove(candidates[0])
        else:
            if any(
                (proposal[i] ^ parts[i]).difference(local).area > 0.001
                for i in indices
                if not proposal[i].equals(parts[i])
            ):
                continue
            yield proposal, [list(line.coords) for line in lines]


def conflict_zones(parts, risks):
    """Remember connected overlap clusters before pairwise seam repairs."""
    zones = []
    for risk in risks:
        if risk["rule"] != "非贯穿接触端重叠":
            continue
        i, j = (n - 1 for n in risk["strokes"])
        cell = parts[i] & parts[j]
        if not cell.area:
            continue
        ids = {i, j}
        for group, region in zones.copy():
            if ids & group and cell.distance(region) < 1e-6:
                zones.remove((group, region))
                ids.update(group)
                cell = cell | region
        zones.append((ids, cell))
    return [
        (tuple(sorted(group)), region)
        for group, region in zones
        if 3 <= len(group) <= 4
    ]


def junction_seeds(parts, failed, risks, prior):
    for indices, cell in prior:
        if any(i + 1 in failed for i in indices):
            yield indices, cell
    for risk in risks:
        if risk["rule"] != "非贯穿接触端重叠":
            continue
        i, j = [n - 1 for n in risk["strokes"]]
        a, b = parts[i], parts[j]
        cell = a & b
        if not cell.area:
            continue
        radius = 2 * max(a.area / a.length, b.area / b.length)
        indices = tuple(
            n
            for n, p in enumerate(parts)
            if n in (i, j)
            or (
                n + 1 in failed
                and p.distance(cell) < radius
                and p.intersects(a)
                and p.intersects(b)
            )
        )
        if 3 <= len(indices) <= 4:
            yield indices, cell


def junctions(parts, guides, failed, risks, prior=()):
    seen = set()
    for indices, cell in junction_seeds(parts, failed, risks, prior):
        key = (indices, cell.bounds)
        if key in seen:
            continue
        seen.add(key)
        for proposal, bridges in junction_partitions(parts, guides, indices, cell):
            yield (
                proposal,
                {
                    "rule": "多笔交汇联合切分",
                    "strokes": [i + 1 for i in indices],
                    "bridges": bridges,
                },
            )


def folded_edges(parts, risks):
    for risk in risks:
        if risk["rule"] != "共用切分桥折返":
            continue
        i, j = [n - 1 for n in risk["strokes"]]
        a, b = parts[i], parts[j]
        if not solid(a) or not solid(b) or (a & b).area > 0.001:
            continue
        for line in shared_edges(a, b):
            pts = list(line.simplify(0.01).coords)
            if len(pts) != 3 or line.length < 2 * dist(pts[0], pts[2]):
                continue
            patch = Polygon(line.coords)
            if (
                not patch.is_valid
                or not 0 < patch.area < 0.01 * min(a.area, b.area)
                or not (a | b).covers(patch)
            ):
                continue
            proposal = list(parts)
            if a.covers(patch):
                proposal[i], proposal[j] = a - patch, b | patch
            elif b.covers(patch):
                proposal[i], proposal[j] = a | patch, b - patch
            else:
                continue
            if solid(proposal[i]) and solid(proposal[j]):
                yield (
                    proposal,
                    {
                        "rule": "共用桥消除折返",
                        "strokes": [i + 1, j + 1],
                        "points": [pts[0], pts[2]],
                    },
                )


def horizontal_contacts(parts, checks):
    """Continue a horizontal edge between native notches at the same height."""
    for i, row in enumerate(checks):
        if row["name"] != "横" or row["reason"] not in (
            "局部差异",
            "横缘起伏异常",
            "横缘突变异常",
        ):
            continue
        bar = parts[i]
        if not solid(bar):
            continue
        width = 2 * bar.area / bar.length
        for j, other in enumerate(parts):
            if (
                j == i
                or not solid(other)
                or not bar.intersects(other)
                or (bar & other).area > 0.001
            ):
                continue
            shared = shared_edges(bar, other)
            if not any(
                1 < edge.length < 4 * width
                and edge.bounds[3] - edge.bounds[1] > 0.1 * width
                for edge in shared
            ):
                continue
            for a, b, line in neck(bar, other, 0.1 * width, 3 * width, 2 * width):
                x, y, X, Y = line.bounds
                if Y - y > 0.01 or not any(
                    edge.distance(line) < 0.01 for edge in shared
                ):
                    continue
                # Require a continuous straight rail on both sides of the bridge.
                rail = LineString([(x - width, y), (X + width, y)])
                if (
                    not a.boundary.buffer(0.02).covers(rail)
                    or (bar ^ a).area > width**2
                ):
                    continue
                proposal = list(parts)
                proposal[i], proposal[j] = a, b
                yield (
                    proposal,
                    {
                        "rule": "沿横画笔缘重接",
                        "strokes": [i + 1, j + 1],
                        "points": list(line.coords),
                    },
                )


def upper_rails(ink):
    """Trace exposed horizontal rails to their lower returns and left contacts."""
    from engine.native_regions import arc, ring

    x, y, right, top = ink.bounds
    # Find horizontal spans exposed in the upper band. The two parallel
    # edges define a local unit h for each branch and contact search.
    for g in getattr(ink, "geoms", [ink]):
        if g.bounds[3] < top - 0.28 * (top - y):
            continue
        pts = ring(g)
        for i, a in enumerate(pts):
            b = pts[(i + 1) % len(pts)]
            span = b[0] - a[0]
            if (
                b[1] != a[1]
                or span < 0.1 * (right - x)
                or a[1] < top - 0.28 * (top - y)
            ):
                continue
            for j in range(i + 1, i + len(pts)):
                c, end = pts[j % len(pts)], pts[(j + 1) % len(pts)]
                h = a[1] - c[1]
                if (
                    end[1] != c[1]
                    or c[0] - end[0] < 0.6 * span
                    or not 3 * h < span < 13 * h
                ):
                    continue
                starts = [
                    q
                    for r in [g.exterior, *g.interiors]
                    for q in list(r.coords)[:-1]
                    if q[1] == c[1] and 0 < a[0] - q[0] < 1.6 * h
                ]
                if len(starts) != 1:
                    continue
                bar = Polygon(arc(pts, a, c) + starts)
                if (
                    solid(bar)
                    and bar.difference(g).area < 0.001
                    and bar.bounds[3] - a[1] < 3 * h
                ):
                    yield bar, h
                    break


def rail_branches(body, bar, thickness):
    """Isolate branches attached to a rail. Only join native inward corners.

    A lower component may still join several branches after the rail is
    removed. Trace the short outer arc on the branch side of each neck.
    """
    from engine.native_regions import arc, corners, ring

    x, level, right, _ = bar.bounds
    h = thickness
    contact = body.boundary.intersection(bar.boundary)
    if contact.length < 0.5 * h:
        return
    pts = ring(body)
    cs = [
        q
        for q in corners(pts)
        if x - 10 * h < q[0] < right and level - 9 * h < q[1] < level
    ]

    def options():
        if solid(body):
            yield body
        for a, b in combinations(cs, 2):
            if dist(a, b) > 2.7 * h or not body.contains(LineString([a, b])):
                continue
            for u, v in ((a, b), (b, a)):
                path = arc(pts, u, v)
                if len(path) > 2:
                    yield Polygon(path)

    for p in options():
        if not solid(p):
            continue
        west, bottom, east, top = p.bounds
        if (
            bottom < level - 9 * h
            or west < x - 10 * h
            or east > right
            or top - bottom < 2 * h
        ):
            continue
        if (
            p.boundary.intersection(contact).length <= 0.5 * h
            or p.difference(body).area > 0.001
        ):
            continue
        # A falling arm straddles the left shoulder. A pendant mark
        # starts on the underside of the rail and stays below it.
        if (
            top > level + h
            and west < x
            and east < x + 5 * h
            and east - west < 11 * h
            and p.area < 36 * h * h
            and bottom < level
        ):
            yield "撇", p
        elif (
            top == level
            and west > x
            and east - west < 6 * h
            and level - bottom < 7 * h
            and p.area < 20 * h * h
        ):
            yield "点", p


def rail_partition(ink, names):
    """Group any number of side-by-side native rails by their geometric roles."""
    bars = sorted(upper_rails(ink), key=lambda item: item[0].bounds[0])
    if not bars or len(bars) != names.count("横"):
        return
    level = bars[0][0].bounds[1]
    if any(abs(bar.bounds[1] - level) > h for bar, h in bars):
        return
    if any(a.bounds[2] > b.bounds[0] for (a, _), (b, _) in pairwise(bars)):
        return
    residual = ink.difference(unary_union([bar for bar, _ in bars]))
    roles = defaultdict(list)
    for bar, h in bars:
        roles["横"].append(bar)
        options = defaultdict(list)
        for body in getattr(residual, "geoms", [residual]):
            for name, p in rail_branches(body, bar, h):
                options[name].append(p)
        for name, parts in options.items():
            # The first neck from the rail must be unambiguous.
            chosen = min(parts, key=lambda g: g.area)
            if any(chosen.difference(p).area > 0.001 for p in parts):
                return
            roles[name].append(chosen)
    if {n: len(v) for n, v in roles.items()} != dict(Counter(names)):
        return
    arranged = [roles[n].pop(0) for n in names]
    region = unary_union(arranged)
    rest = ink.difference(region)
    if (
        rest.is_empty
        or rest.bounds[3] >= level
        or region.bounds[3] != ink.bounds[3]
        or sum(p.area for p in arranged) - region.area > 0.001
    ):
        return
    return arranged


def trim_contact_guide(guide, part, remainder):
    """End a projected guide at the shared chord when it runs into another operand."""
    if len(guide) < 2 or not part.touches(remainder):
        return guide
    axis = LineString(guide)
    clipped = axis.intersection(part)
    if (
        clipped.geom_type != "LineString"
        or clipped.is_empty
        or clipped.length < axis.length / 2
    ):
        return guide
    seam = part.boundary.intersection(remainder.boundary)
    hit = axis.intersection(seam)
    if hit.geom_type != "Point" or hit.is_empty:
        return guide
    # Keep the original direction, including when the contact is at entry.
    for rev in (False, True):
        points = guide[::-1] if rev else guide
        if not remainder.contains(Point(points[-1])):
            continue
        for i, segment in enumerate(pairwise(points), 1):
            if LineString(segment).distance(hit) < 1e-6:
                result = np.vstack([points[:i], hit.coords[0]])
                return result[::-1].copy() if rev else result
    return guide


def prefer_anchored(original, candidate):
    """Preserve passes. For tied drafts prefer a proven non-overlapping seam."""
    from engine.assignment_quality import review_rank

    if original[2]["passed"] or candidate[2].get("rejected_layout"):
        return False
    if candidate[2]["passed"]:
        return True
    before, after = review_rank(original), review_rank(candidate)
    if after > before or after[-1] > before[-1]:
        return False
    if after < before:
        return True
    slots = set(candidate[2]["anchored_slots"])
    parts = original[0][0]
    upper = unary_union([p for i, p in enumerate(parts, 1) if i in slots])
    lower = unary_union([p for i, p in enumerate(parts, 1) if i not in slots])
    return upper.intersection(lower).area > 0.001
