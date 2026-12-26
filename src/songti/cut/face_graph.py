"""Join face islands along in-ink paths, then redistribute small residual pieces."""

import heapq
from collections import defaultdict

import numpy as np
import shapely as sh
from shapely.ops import unary_union


def _adjacency(faces):
    """Point contacts cannot carry ink between two pieces of a stroke."""
    neighbors = defaultdict(list)
    faces_array = np.array(faces)
    adjacent = sh.touches(faces_array[:, None], faces_array[None, :])
    for i, j in zip(*np.where(np.triu(adjacent, 1))):
        if faces[i].intersection(faces[j]).length > 1:
            neighbors[i].append(j)
            neighbors[j].append(i)
    return neighbors


class FaceGraph:
    """A row is a face, a column is a stroke. Crossings can have multiple owners."""

    def __init__(self, faces, owner, scores, *, anchored=False):
        self.faces = faces
        self.owner = owner
        self.scores = scores
        self.anchored = anchored
        self.neighbors = _adjacency(faces)
        self.interior = [face.representative_point() for face in faces]

    def _merge(self, slot):
        return unary_union(
            [f for f, owned in zip(self.faces, self.owner[:, slot], strict=True) if owned]
        )

    def _members(self, slot, part):
        return [
            i
            for i, point in enumerate(self.interior)
            if self.owner[i, slot] and part.contains(point)
        ]

    def _allowed(self, i, slot):
        return not self.anchored or self.scores[i, slot] >= 0

    def _bridge(self, slot, source):
        """Find a minimum-cost path to another island of this same stroke."""
        queue = [(0, int(i), []) for i in source]
        seen = set()
        while queue:
            cost, i, via = heapq.heappop(queue)
            if cost > 9000:
                break
            if i in seen:
                continue
            seen.add(i)
            if self.owner[i, slot] and i not in source:
                self.owner[via, slot] = True
                return True
            for other in self.neighbors[i]:
                if other in seen or not self._allowed(other, slot):
                    continue
                # Low coverage and large area both raise the cost of borrowing a face.
                step = (1 - self.scores[other, slot]) * self.faces[other].area
                heapq.heappush(queue, (cost + step + 5, other, via + [other]))
        return False

    def _connect(self, slot):
        # Leave missing strokes to placement retries. An empty column has no
        # evidence to start a path, even when its guide grazes a nearby face.
        if not self.owner[:, slot].any():
            return
        for _ in range(6):
            parts = sorted(sh.get_parts(self._merge(slot)), key=lambda p: -p.area)
            if len(parts) < 2:
                return
            if not self._bridge(slot, self._members(slot, parts[0])):
                return

    def _redistribute(self, slot):
        parts = sorted(sh.get_parts(self._merge(slot)), key=lambda p: -p.area)
        for part in parts[1:]:
            if part.area > max(parts[0].area * 0.42, 1600):
                continue
            stray = self._members(slot, part)
            neighbors = [
                a
                for i in stray
                for a in self.neighbors[i]
                if not self.owner[a, slot] and self._allowed(a, slot)
            ]
            if not neighbors:
                continue
            candidates = np.where(self.owner[neighbors].any(0))[0]
            self.owner[stray, slot] = False
            for i in stray:
                if not self.owner[i].any():
                    target = max(
                        candidates,
                        key=lambda t, face=i: (
                            self.scores[face, t]
                            + self.faces[face].intersection(self._merge(t)).length / 200
                        ),
                    )
                    self.owner[i, target] = True

    def assemble(self):
        """Connect all strokes before handing any residual islands to neighbors."""
        slots = range(self.owner.shape[1])
        for slot in slots:
            self._connect(slot)
        for slot in slots:
            self._redistribute(slot)
        return [self._merge(slot) for slot in slots]
