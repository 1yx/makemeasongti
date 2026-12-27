"""Transfer candidate stroke contours and internal seams into target coordinates."""

import numpy as np
from shapely.geometry import LineString, Point

from songti.cut.joins.topology import adjacency, match_shoulder, shoulders
from songti.cut.library import active_library
from songti.cut.projection import Projection
from songti.cut.projection import ProjectionMode as Mode
from songti.cut.retrieval.placement import Placement
from songti.cut.retrieval.transfer import (
    box,
    donor,
    donor_risks,
    fit,
    glyph,
    permitted,
    pick,
    provenance,
    seq,
    signature,
    strict_operands,
)
from songti.cut.retrieval.trials import blocks
from songti.geometry import shape


def _placement(k, mode, retry, target):
    if isinstance(retry, dict):
        return _reopen(k, retry, target)
    plans, fixed = blocks(k, mode, lambda: Placement(k, mode).build())
    if retry:
        plans = _replace_blocks(k, retry, target, plans, fixed)
    return plans, fixed


def _reopen(k, retry, target):
    """Preserve the chosen blocks except for the requested slot's donor."""
    plans, fixed = [], {}
    for m in retry["matches"]:
        ids = [j - 1 for j in m["slots"]]
        b = np.array(m["bounds"])
        if retry["slot"] in m["slots"]:
            key = tuple(seq(k)[j] for j in ids)
            (err, c, i), first = pick(key, b, target, set(), k, slots=ids, candidates=retry["pool"])
        else:
            err, c, i = m["score"], m["char"], m["source"] - 1
            if c == "骨架":
                c = None
            first = (err, c, i)
        plans.append((ids, b, err, c, i, first))
        for slot, points in m.get("anchors", {}).items():
            fixed[int(slot)] = np.asarray(points)
    return plans, fixed


def _replace_blocks(k, retry, target, plans, fixed):
    original, slots, avoid = retry
    # Keep unrelated donors, including their original affine boxes.
    if fixed or any(m["char"] == "骨架" for m in original):
        raise ValueError("fixed anchors")
    replacement = [plan for plan in plans if set(plan[0]) <= slots]
    if not replacement or set().union(*(set(plan[0]) for plan in replacement)) != slots:
        raise ValueError("unaligned retry")
    plans = []
    for m in original:
        ids = [i - 1 for i in m["slots"]]
        if slots.intersection(ids):
            if not slots.issuperset(ids):
                raise ValueError("partial block")
            continue
        c, i = m["char"], m["source"] - 1
        plans.append((ids, np.array(m["bounds"]), m["score"], c, i, (m["score"], c, i)))
    for ids, b, err, c, i, first in replacement:
        if avoid:
            key = tuple(seq(k)[j] for j in ids)
            candidates = next((op.pool for op in strict_operands.get() if op.ids == ids), None)
            (err, c, i), first = pick(key, b, target, avoid, k, slots=ids, candidates=candidates)
            if (c, i) in avoid:
                raise ValueError("no alternative")
        plans.append((ids, b, err, c, i, first))
    return plans


def describe_match(ids, b, err, c, i, first, fixed):
    n = len(ids)
    source = active_library().templates[c]
    approval = dict(sha256=source["sha256"], via=source["kind"])
    return dict(
        char=c,
        approval=approval,
        template_source=provenance(c, i, n),
        source=i + 1,
        target=ids[0] + 1,
        slots=[j + 1 for j in ids],
        count=n,
        score=round(err, 3),
        classes=signature(c, i, n),
        outline_classes=[" · ".join(v) for v in active_library().outline.vectors[c][i : i + n]]
        if active_library().outline
        else [],
        anchors={j: fixed[j].tolist() for j in ids if j in fixed},
        risks=donor_risks(c, i, n),
        alternative=dict(
            char=first[1],
            source=first[2] + 1,
            score=round(first[0], 3),
            risks=donor_risks(first[1], first[2], n),
        )
        if first[1:] != (c, i)
        else None,
        bounds=b.tolist(),
    )


def _shared_edges(src, a, b):
    """Map only edges that touch a different donor stroke."""
    polys = [shape(s) for s in src]
    for h, s in enumerate(src):
        for _, _, lines, _ in s:
            for u, v in lines:
                if np.linalg.norm(v - u) < 6:
                    continue
                if any(m != h and g.distance(Point((u + v) / 2)) < 1 for m, g in enumerate(polys)):
                    yield fit(np.array([u, v]), a, b)


def skeleton_reference(points, frame, slot):
    """Use a directed skeleton as a prior only when a slot has no eligible donor."""
    points = np.asarray(points, dtype=float)
    guide = fit(points, box(points) + [[-1, -1], [1, 1]], frame)
    prior = LineString(guide).buffer(25, join_style="mitre")
    record = dict(
        char="骨架",
        source=1,
        target=slot + 1,
        slots=[slot + 1],
        count=1,
        score=1.0,
        classes=["缺少同型模板"],
        bounds=frame.tolist(),
    )
    return prior, guide, record


def project_donors(k, mode=Mode.STANDARD, retry=None) -> Projection:
    native = active_library().ink(k)
    plans, fixed = _placement(k, mode, retry, native.mask)
    paths = [None] * len(seq(k))
    guides = paths.copy()
    matches = []
    cuts = []
    locks = {}
    targets = None
    names = [s[0] for s in seq(k)]
    for ids, b, err, c, i, first in plans:
        n = len(ids)
        if c is None:
            slot = ids[0]
            points = active_library().structures[k][slot]["points"]
            prior, guides[slot], record = skeleton_reference(points, b, slot)
            paths[slot] = [np.array(prior.exterior.coords[:-1])]
            matches.append(record)
            continue
        if c == k:
            raise ValueError("self template: " + k)
        if not permitted(k, ids, c, i):
            raise ValueError("incompatible transfer layout")
        src, a, _ = donor(c, i, n)
        matches.append(describe_match(ids, b, err, c, i, first, fixed))
        for h, stroke in enumerate(src):
            paths[ids[h]] = [fit(p, a, b) for p, *_ in stroke]
            guides[ids[h]] = fit(np.array(glyph(c)["medians"][i + h]), a, b)
        for h, (left, top) in enumerate(zip(ids, ids[1:])):
            if (
                top != left + 1
                or left in fixed
                or top in fixed
                or names[left] != "竖"
                or not names[top].startswith("横折")
            ):
                continue
            for seam in shoulders(adjacency(src[h]), adjacency(src[h + 1]), shared=True):
                if targets is None:
                    boundary = adjacency(native.loops)
                    targets = list(shoulders(boundary, boundary))
                projected = fit(seam, a, b)
                pair = match_shoulder(projected, targets, native.shape)
                if pair is not None:
                    locks[tuple(map(tuple, projected))] = pair
                    locks[tuple(map(tuple, projected[::-1]))] = pair[::-1]
        cuts.extend(_shared_edges(src, a, b))
    for i, p in fixed.items():
        guides[i] = fit(guides[i], box(np.vstack(paths[i])), box(p))
        paths[i] = [p]
    assert all(paths)
    return Projection(paths, guides, matches, cuts, locks)
