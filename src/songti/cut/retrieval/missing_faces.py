"""Partition leftover ink and attach unclaimed faces to their nearest body anchors."""

import numpy as np
from shapely.geometry import LineString, Point
from shapely.ops import split, unary_union

from songti.cut.joins.joint_seam import solid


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
            if not owner.contains(bridge) or owner.boundary.intersection(bridge).length > 0.001:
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
            ~locked & (support[:, j] >= 0.28) & (extent[:, j] >= 0.04) & (area[:, 0] >= 100)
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
                            overlap = cell.intersection(prior).area / cell.union(prior).area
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
        if all(map(solid, trial)) and unary_union(trial).symmetric_difference(ink).area <= 0.001:
            yield trial, priors, guides, matches, seams, faces, ink
