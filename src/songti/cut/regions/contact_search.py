"""Try local seam changes when whole-outline thresholds skip a stroke count.

A row of perfectly aligned contacts may appear as a single event. Conversely
a curved join can have support at both ends without a straight continuation.
Keep four-arm crossings fixed while reconsidering those local contacts.
"""

from dataclasses import dataclass
from heapq import nsmallest
from itertools import combinations

import numpy as np
from shapely.geometry import LineString

from songti.cut.assignment_quality import continuation

MAX_CHANGES = 3
MAX_OPTIONS = 12
MAX_TRIALS = 8


@dataclass(frozen=True)
class Link:
    """An interior chord whose two endpoints are actual concave corners."""

    line: LineString
    ends: tuple[int, int]
    confidence: float
    narrow: bool

    @property
    def oblique_tip(self):
        # A short diagonal cap can change slope markedly over its length.
        a, b = self.line.coords
        return self.line.length < 25 and min(abs(p - q) for p, q in zip(a, b)) > 5


def _cleft(axis, notch, side):
    """Two diverging arms can separate from a stem just below a bar.

    Both rays at the bottom of the cleft point away from the bar. A
    near-axial continuation and a transverse edge mark the shoulder.
    """
    if np.dot(notch[0], notch[1]) < 0.88 or min(notch @ -axis) < 0.85:
        return False
    values = side @ -axis
    return max(values) > 0.94 and min(abs(values)) < 0.35


def _additions(corners, tangents, parts, chosen):
    """Rank new chords contained wholly inside one unbroken stroke."""
    used = {link.ends for link in chosen}
    for i, j in combinations(range(len(corners)), 2):
        if (i, j) in used:
            continue
        a, b = corners[i], corners[j]
        length = np.linalg.norm(b - a)
        if not 4 <= length <= 240:
            continue
        axis = (b - a) / length
        left, right = tangents[tuple(a)], tangents[tuple(b)]
        alignment = min(max(left @ -axis), max(right @ axis))
        if length <= 165 and alignment >= 0.74:
            quality = 0.5 * (alignment + continuation(a, b, tangents))
        elif _cleft(axis, left, right) or _cleft(-axis, right, left):
            quality = 0.5
        else:
            continue
        segment = LineString([a, b])
        # A chord inside a shared core would cut both strokes at once.
        if sum(segment.relate_pattern(piece, "1FF******") for piece in parts) != 1:
            continue
        if any(not (segment.disjoint(link.line) or segment.touches(link.line)) for link in chosen):
            continue
        yield 1 - quality, (i, j), segment


def _removals(chosen, faces, inside):
    """Only remove a boundary separating two simple cells, never a crossing."""
    for link in chosen:
        if any(faces[i].covers(link.line) for i in inside):
            continue
        if sum(p.covers(link.line) for p in faces) == 2:
            yield link.confidence + int(link.narrow), link.ends, link.line


def alternatives(corners, tangents, chosen, parts, faces, inside, delta):
    """Generate a bounded number of seam graphs, ordered by local support."""
    if not 0 < abs(delta) <= MAX_CHANGES:
        return
    choices = (
        _additions(corners, tangents, parts, chosen)
        if delta > 0
        else _removals(chosen, faces, inside)
    )
    ranked = nsmallest(MAX_OPTIONS, choices, key=lambda item: item[:2])
    plans = combinations(ranked, abs(delta))
    for changes in nsmallest(MAX_TRIALS, plans, key=lambda plan: sum(v[0] for v in plan)):
        if delta < 0:
            removed = {ends for _, ends, _ in changes}
            yield [link for link in chosen if link.ends not in removed]
        else:
            additions = [Link(line, ends, 1 - loss, False) for loss, ends, line in changes]
            if not any(a.line.crosses(b.line) for a, b in combinations(additions, 2)):
                yield [*chosen, *additions]
