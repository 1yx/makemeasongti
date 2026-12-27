"""Evaluate whole stroke assignments, never individual cells of a crossing."""

import numpy as np
import shapely as sh
from shapely.ops import split

from songti.cut.joins.joint_seam import solid
from songti.cut.projection import ProjectionMode as Mode


def assign_faces(faces, shapes, scores, mode):
    """Cover unclaimed ink, never fill a missing slot by copying claimed ink."""
    # Shared owners are provisional until resolve_contacts can inspect
    # the assembled arms on both sides of each native seam.
    # Buffered guides can cover less than half a crossing cell. Try both
    # owners when the guides agree, then require the normal ownership audit.
    minimum, gap = (0.42, 0.42) if mode == Mode.SHARED_MASS else (0.53, 0.23)
    owner = (scores > minimum) & (scores >= scores.max(1)[:, None] - gap)
    for i, f in enumerate(faces):
        if not owner[i].any():
            m = (
                scores[i].argmax()
                if scores[i].max() > 0.02
                else np.argmin(
                    np.where(
                        scores[i] >= 0,
                        sh.distance(shapes, f.representative_point()),
                        np.inf,
                    )
                )
            )
            owner[i, m] = True

    return owner


def reversed_axis(name, part, prior):
    if name not in ("横", "竖") or part.is_empty or prior.is_empty:
        return False
    axis = int(name == "竖")

    def spans(g):
        x, y, right, top = g.bounds
        size = (right - x, top - y)
        return size[axis], size[1 - axis]

    along, across = spans(part)
    length, width = spans(prior)
    # A compact end or a slanted sweep alone cannot establish a reversed axis.
    return length > 1.5 * width and across > max(2 * along, 1.5 * width)


def has_empty_outline(candidate) -> bool:
    return any(part.is_empty for part in candidate[0][0])


def review_rank(candidate):
    """Prefer complete drawings, coherent regions, then fewer flagged strokes."""
    result, _, gate = candidate
    parts, priors = result[:2]
    rows = gate["checks"]
    broken = 0
    for row, part, prior in zip(rows, parts, priors, strict=True):
        broken += (
            part.is_empty
            or part.geom_type != "Polygon"
            or not part.is_valid
            or bool(part.interiors)
            or reversed_axis(row["name"], part, prior)
            or row["reason"] in {"笔画区域重复", "交叉区存在多重归属", "非贯穿接触端重叠"}
        )
    return (
        has_empty_outline(candidate),
        broken,
        sum(bool(r["reason"]) for r in rows),
    )


def complete_partition(result) -> bool:
    """Can a failed assignment still be drawn as a complete proposal?

    Preserve crossings, but reject a slot that only repeats another stroke.
    This tests whether there is a drawing to inspect. It cannot clear any
    unresolved fit or determine the independent verdict.
    """
    parts, priors, guides, *_, ink = result
    if not parts or not (len(parts) == len(priors) == len(guides)):
        return False
    if not all(map(solid, parts)) or ink.is_empty or not ink.is_valid:
        return False
    for guide in guides:
        points = np.asarray(guide)
        if (
            points.ndim != 2
            or points.shape[1] != 2
            or len(points) < 2
            or not np.isfinite(points).all()
            or np.array_equal(points[0], points[-1])
        ):
            return False
    if sh.union_all(parts).symmetric_difference(ink).area > 0.001:
        return False
    return not any(
        part.covered_by(other)
        for i, part in enumerate(parts)
        for j, other in enumerate(parts)
        if i != j and part.area <= other.area
    )


def region_draft(candidates):
    """Keep one whole failed attempt if all regular layouts left a gap."""
    for result, log, proof in sorted(candidates, key=review_rank):
        if proof.get("passed") or not any(row["reason"] for row in proof["checks"]):
            continue
        try:
            complete = complete_partition(result)
        except (ValueError, sh.errors.GEOSException):
            continue
        if complete:
            return result, log, dict(proof, retrieval="region-draft", passed=False)
    return None


def audit_axes(rows, parts, priors):
    for row, part, prior in zip(rows, parts, priors, strict=True):
        if reversed_axis(row["name"], part, prior):
            row["reason"] = row["reason"] or "笔身主方向与笔名相反"
            row["axis_conflict"] = True
    return rows


def continuation(a, b, tangents):
    """Two inward corners interrupt one continuous side of a stroke.

    At both corners a ray must continue the chord outwards. The other
    rays must point into the same half plane (the touching stroke).
    A crossing can also have this signature on one rail, so it is only
    a candidate, never sufficient evidence to trim either stroke.
    """
    delta = b - a
    length = np.linalg.norm(delta)
    if length < 0.01:
        return 0.0
    axis = delta / length
    side = []
    confidence = 1.0
    for p, direction in ((a, -axis), (b, axis)):
        rays = tangents[tuple(p)]
        cosines = rays @ direction
        i = int(cosines.argmax())
        confidence = min(confidence, float(cosines[i]))
        x, y = rays[1 - i]
        side.append(axis[0] * y - axis[1] * x)
    return confidence if side[0] * side[1] > 0 else 0.0


def contact_chord(a, b, tangents):
    return continuation(a, b, tangents) >= 0.98


def short_contact(ink, chord, shapes):
    """Admit an otherwise filtered chord only inside ink near two donors."""
    # Endpoints may touch the outline, the open chord must not.
    if not chord.relate_pattern(ink, "1FF******"):
        return False
    # Use the same local reach as vertex snapping. A donor can stop short
    # of the contact. Require different donor support on its two banks.
    local = ink.intersection(chord.centroid.buffer(25))
    banks = [
        p
        for component in sh.get_parts(local)
        if component.geom_type == "Polygon" and component.contains(chord)
        for p in split(component, chord).geoms
        if p.covers(chord)
    ]
    if len(banks) != 2:
        return False
    owners = []
    for p in banks:
        hits = sh.area(sh.intersection(shapes, p))
        best = hits.argmax()
        if hits[best] <= 0.02 * p.area or np.count_nonzero(hits == hits[best]) > 1:
            return False
        owners.append(best)
    return owners[0] != owners[1]


def resolve_contacts(parts, seams, *, locked=()):
    """Resolve terminal ownership on the assembled faces before straightening.

    Inspect the complete strokes, not an isolated triangle in a crossing.
    Only an internal tab behind a native contact chord can change owners.
    A through arm retains exposed ink beyond the chord or would disconnect
    its stroke. In either case we must preserve it.
    """
    if not seams:
        return
    tree = sh.STRtree(parts)
    for a, b in seams:
        line = sh.LineString([a, b])
        ids = set(tree.query(line, predicate="intersects"))
        if len(ids) != 2 or ids.intersection(locked):
            continue
        i, j = sorted(ids)
        if not all(solid(parts[n]) and parts[n].boundary.covers(line.boundary) for n in (i, j)):
            continue
        # Exactly one stroke extends across this seam. The other already
        # follows it or has a matching notch. Never break a shared crossing.
        inside = [parts[n].contains(line) for n in (i, j)]
        if sum(inside) != 1:
            continue
        if inside[1]:
            i, j = j, i
        branch, host = parts[i], parts[j]
        cut = split(branch, line).geoms
        if len(cut) != 2:
            continue
        tab, body = sorted(cut, key=lambda p: p.area)
        if tab.area > 0.14 * min(branch.area, host.area) or not solid(body):
            continue
        # The partner must surround the entire detour. Even a short exit
        # on the far side is evidence of a real arm, not a protruding cap.
        if tab.boundary.difference(line).difference(host).length > 1e-6:
            continue
        if any(n not in ids and parts[n].intersection(tab).area > 1e-6 for n in tree.query(tab)):
            continue
        restored = host.union(tab)
        if not solid(restored) or body.intersection(restored).area > 1e-6:
            continue
        parts[i], parts[j] = body, restored
        tree = sh.STRtree(parts)
