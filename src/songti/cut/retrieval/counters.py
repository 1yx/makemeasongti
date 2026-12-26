"""Match enclosed spaces to donor frames and extend guides through contact points."""

from itertools import groupby

import numpy as np
from shapely.geometry import LineString, Polygon

from songti.cut.library import active_library


def counter_frames(ink):
    """Build one native box per vertically stacked run of rectangular counters."""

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
                if 18 <= row[-1][0, 1] - h[1, 1] <= 45 and np.max(abs(row[-1][:, 0] - h[:, 0])) < 8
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
            frames.append((len(row), window, outer if isolated else None, row[0][:, 1].mean()))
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
            left_side, b = h[0]
            r, t = h[1]
            line = LineString([(left_side - 110, mid), (r + 110, mid)])
            cross = ink.intersection(line)
            runs = [
                p.bounds for p in getattr(cross, "geoms", [cross]) if p.geom_type == "LineString"
            ]
            left = [
                x for x, _, z, _ in runs if abs(z - left_side) < 4 and 32 <= left_side - x <= 88
            ]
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
        if min(width, height) <= 0 or np.linalg.norm(top - inner) > 0.15 * min(width, height):
            continue
        previous = top[1]
        for j in range(i + 2, len(atoms)):
            if atoms[j]["feature"] != "横":
                break
            a, b = np.asarray(atoms[j]["points"])[[0, -1]]
            if max(abs(a[0] - foot[0]), abs(b[0] - right[0])) > 0.18 * width or a[1] >= previous:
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
        if any(((a == slots) != (b == j)) and abs(c - cost) < 0.07 for c, a, b in proposals):
            continue
        picked[slots] = targets[j][2]
        taken.add(j)
    return picked


def counter_plan(k, result):
    """Reproject donor subspans using native windows, preserving donor identity."""
    from songti.cut.retrieval import transfer as t

    _parts, priors, guides, matches, _, _, ink = result
    frames = match_counters(active_library().structures[k], ink, priors)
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
    touched.update(extend_approach(plan, active, active_library().structures[k], ink, guides))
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
