"""Propose complete stroke regions from the native outline alone.

A contact interrupts one straight or gently curved edge. Four such interruptions
can bound a crossing, where the two pairs of opposite arms share the centre.
The output has no stroke names or ordering. Retrieval pairs it with the slots.
"""

from __future__ import annotations

from itertools import combinations, pairwise

import numpy as np
from shapely.geometry import LineString, Point
from shapely.ops import polygonize, unary_union

from songti.cut.assignment_quality import continuation
from songti.cut.joins.joint_seam import solid
from songti.cut.mesh import inward_corners
from songti.cut.projection import Ink
from songti.cut.regions.contact_search import MAX_CHANGES, Link, alternatives


def _shoulder(a, b, tangents):
    """A sloping stem cap with a rightward stroke attached immediately below."""
    high, low = sorted((a, b), key=lambda p: -p[1])
    dx, dy = high - low
    if not (15 <= dy <= 60 and -5 <= dx <= dy * 0.72):
        return False
    upper, lower = tangents[tuple(high)], tangents[tuple(low)]
    return (
        any(y < -0.98 for _, y in lower)
        and any(x > 0.82 and y >= -0.1 for x, y in lower)
        and any(x < -0.75 and y > 0.1 for x, y in upper)
        and any(x > 0.65 and y >= -0.1 for x, y in upper)
    )


def _fold(ink, link, tangents):
    """An upright dangling from the right end of a bar belongs to the turn."""
    a, b = sorted(link.line.coords)
    width = b[0] - a[0]
    if width < 25 or abs(b[1] - a[1]) > 14:
        return False
    if not all(any(y < -0.9 for _, y in tangents[q]) for q in (a, b)):
        return False
    shelf = Point(b[0] + 0.84 * width, b[1] + 0.25 * width)
    return not ink.covers(shelf)


def _chords(ink, corners, tangents):
    for i, j in combinations(range(len(corners)), 2):
        a, b = corners[i], corners[j]
        length = np.linalg.norm(a - b)
        if not 2 <= length <= 165:
            continue
        score = continuation(a, b, tangents)
        shoulder = _shoulder(a, b, tangents)
        # When all four rays recede, only the narrow ends of these
        # two regions touch. A short diagonal can be longer than a
        # perpendicular pinch even when the two widths are identical.
        axis = (b - a) / length
        narrow = length <= 16 or (
            length <= 28
            and max(tangents[tuple(a)] @ axis) < -0.2
            and min(tangents[tuple(b)] @ axis) > 0.2
        )
        if not narrow and score < 0.84 and not shoulder:
            continue
        link = Link(LineString([a, b]), (i, j), score, narrow)
        # The open segment must stay inside the ink. In particular it may
        # neither cross a counter nor follow an existing edge.
        if link.line.relate_pattern(ink, "1FF******"):
            yield link, shoulder


def _cells(ink, links):
    net = unary_union([ink.boundary, *(link.line for link in links)])
    faces = [p for p in polygonize(net) if ink.contains(p.representative_point())]
    inside = {i for i, p in enumerate(faces) if p.boundary.intersection(ink.boundary).length < 1e-5}
    return faces, inside


def _select(ink, links, tangents, threshold):
    candidates = [
        link
        for link, _ in links
        if link.confidence >= 0.84
        and link.line.length >= 4
        and (link.confidence >= threshold or link.oblique_tip)
    ]
    faces, inside = _cells(ink, candidates)
    # A crossing consumes all four contacts before a local shoulder or
    # terminal can claim any of them. Reject line slivers as crossing cores.
    centres = [
        faces[i]
        for i in inside
        if len(faces[i].exterior.coords) == 5
        and faces[i].area > 50
        and faces[i].area / faces[i].length > 2.3
    ]
    chosen = [c for c in candidates if any(core.covers(c.line) for core in centres)]
    used = {i for c in chosen for i in c.ends}
    # Two touching serifs can have a very narrow isthmus. Prefer this
    # short chord to cutting through the adjacent full-width shaft.
    necks = [c for c, _ in links if c.narrow]
    rails = [
        c for c in sorted(candidates, key=lambda c: -c.confidence) if not _fold(ink, c, tangents)
    ]
    shoulders = [c for c, shoulder in links if shoulder]
    for link in [*necks, *rails, *shoulders]:
        if used.isdisjoint(link.ends):
            chosen.append(link)
            used.update(link.ends)
    return chosen


def _arms(faces, centre):
    """Return four distinct adjacent faces in boundary order."""
    ring = centre.exterior.coords
    if len(ring) != 5 or centre.interiors:
        return None
    arms = []
    for a, b in pairwise(ring):
        side = LineString([a, b])
        adjacent = [i for i, p in enumerate(faces) if p is not centre and p.covers(side)]
        if len(adjacent) != 1:
            return None
        arms.extend(adjacent)
    return arms if len(set(arms)) == 4 else None


def through_strokes(faces, inside):
    """Join opposite arms through each core. No arm may disappear into a loop."""
    groups = [{i} for i in range(len(faces)) if i not in inside]
    for centre in sorted(inside):
        arms = _arms(faces, faces[centre])
        if arms is None or not inside.isdisjoint(arms):
            return None
        for a, b in ((arms[0], arms[2]), (arms[1], arms[3])):
            touching = [g for g in groups if a in g or b in g]
            if len(touching) != 2:
                return None
            first, second = touching
            groups.remove(first)
            groups.remove(second)
            groups.append(first | second | {centre})
    parts = [unary_union([faces[i] for i in sorted(g)]) for g in groups]
    return parts if all(map(solid, parts)) else None


def partitions(native: Ink, count: int):
    """Yield distinct complete proposals, leaving ambiguous ink unresolved."""
    corners, tangents = inward_corners(native.loops)
    links = list(_chords(native.shape, corners, tangents))
    seen = set()
    closest = None
    exact = False
    # The set of edges can only change at an observed alignment value.
    # Visit each event, including the case with just tapers and shoulders.
    levels = {link.confidence for link, _ in links if link.confidence >= 0.84}
    for threshold in sorted(levels | {float("inf")}, reverse=True):
        chosen = _select(native.shape, links, tangents, threshold)
        key = frozenset(link.ends for link in chosen)
        if key in seen:
            continue
        seen.add(key)
        faces, inside = _cells(native.shape, chosen)
        # Each through crossing replaces the central face and four arms
        # by two strokes, reducing the number of regions by three.
        delta = count - (len(faces) - 3 * len(inside))
        if delta and (
            exact or abs(delta) > MAX_CHANGES or (closest and abs(delta) >= abs(closest[-1]))
        ):
            continue
        parts = through_strokes(faces, inside)
        if not parts:
            continue
        if delta:
            closest = (chosen, parts, faces, inside, delta)
        elif len(parts) == count:
            exact = True
            yield parts, {tuple(link.line.coords): "continuity" for link in chosen}, faces
    if not exact and closest:
        for chosen in alternatives(corners, tangents, *closest):
            faces, inside = _cells(native.shape, chosen)
            if len(faces) - 3 * len(inside) != count:
                continue
            parts = through_strokes(faces, inside)
            if parts and len(parts) == count:
                yield parts, {tuple(link.line.coords): "contact" for link in chosen}, faces
