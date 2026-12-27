"""Place whole components first, then fit only the unavailable subspans."""

from collections import defaultdict

import numpy as np

from songti.cut.library import active_library
from songti.cut.projection import ProjectionMode as Mode
from songti.cut.projection import raster, region_mask
from songti.cut.regions.frame import detached_frame
from songti.cut.retrieval.bars import detached_crossings, inserted_rows, interleaved_regions
from songti.cut.retrieval.components import operand_edges, partitions
from songti.cut.retrieval.transfer import (
    available,
    box,
    choices,
    donor,
    eligible,
    fit,
    indexed,
    lookup,
    permitted,
    pick,
    search,
    seq,
    strict_operands,
    tight,
)
from songti.geometry import shape


class Placement:
    """Build one ordered list of donor blocks and any fixed native outlines."""

    def __init__(self, char: str, mode: Mode):
        self.library = active_library()
        self.char = char
        self.descend = mode == Mode.NESTED
        self.mode = Mode.STANDARD if self.descend else mode
        self.native = self.library.ink(char)
        self.ink = self.native.shape
        self.atoms = self.library.structures[char]
        self.sequence = seq(char)
        self.avoid = set()
        self.plans = []

    def build(self):
        ids = list(range(len(self.atoms)))
        frame = np.array(self.ink.bounds).reshape(2, 2)
        strict = strict_operands.get()
        if strict:
            return self._direct(ids, strict)
        if lookup.get() == "regions":
            return self._detached(ids)
        if self.mode in (Mode.STANDARD, Mode.EXPAND, Mode.BROAD, Mode.COMPONENTS):
            if self._interleaved(frame):
                return self.plans, {}
        if self.mode == Mode.PARTITION:
            return self._partition(ids)
        if self.mode == Mode.DETACHED_FRAME:
            return self._frame(ids)
        marked = self._water(ids, frame)
        if marked is not None:
            return marked
        self.visit(ids, frame, 0, self.native.mask)
        return self.plans, {}

    def key(self, ids):
        return tuple(self.sequence[i] for i in ids)

    def emit(self, ids, b, mask, flex):
        if len(ids) == 1 and not choices(self.key(ids), self.char, ids):
            # Do not substitute a different stroke type for a rare turn.
            self.plans.append((ids, b, 1.0, None, 0, None))
            return
        context = None
        glyph_model = self.library.catalog["models"][self.char]["glyph"]
        op = glyph_model.get("operator")
        if op in ("⿰", "⿱"):
            for slot, component in enumerate(glyph_model["operandList"]):
                if ids == [
                    j
                    for j, atom in enumerate(self.atoms)
                    if atom["path"][0] == f"{self.char}[{slot}]"
                ]:
                    context = op, slot, component
                    break
        native = detached_crossings(self.ink, b, [s[0] for s in self.key(ids)])
        candidates = None
        if native is not None and self.library.outline:
            native, parts = native
            vectors, _ = self.library.outline.classify(self.key(ids), parts)
            # A complete isolated group gives direct evidence for every slot.
            # Search by stroke sequence across components before ranking images.
            compatible = [
                (c, i)
                for c, i in self.library.patterns[tuple(s[0] for s in self.key(ids))]
                if c != self.char
                and self.library.outline.vectors[c][i : i + len(ids)] == vectors
                and permitted(self.char, ids, c, i)
            ]
            if compatible:
                candidates = compatible
                context = None
                b = np.array(native.bounds).reshape(2, 2)
                mask = raster([np.asarray(native.exterior.coords) + [0, 110]])
                flex = False
        (err, c, i), first = pick(
            self.key(ids), b, mask, self.avoid, self.char, context, ids, candidates
        )
        if flex and self.mode != Mode.BROAD and min(b[1] - b[0]) > 45:
            b = search(donor(first[1], first[2], len(ids))[2], mask, b)
            (err, c, i), first = pick(self.key(ids), b, mask, self.avoid, self.char, context, ids)
        self.plans.append((ids, b, err, c, i, first))

    def visit(self, ids, b, depth, mask, flex=False):
        # Keep the normal whole-block attempts. In spatial search, descend
        # nested IDS splits as well, even without horizontal anchor rows.
        branches = {self.atoms[i]["path"][depth] for i in ids if depth < len(self.atoms[i]["path"])}
        nested = self.descend and len(branches) > 1 and all("[" in name for name in branches)
        if (
            not nested
            and available(self.key(ids), self.char, ids)
            and not (self.mode == Mode.SUBSPANS and depth == 0)
            and not (
                (self.mode == Mode.COMPONENTS or lookup.get() == "spatial")
                and depth == 0
                and len({a["path"][0] for a in self.atoms}) > 1
            )
        ) or len(ids) == 1:
            self.emit(ids, b, mask, flex)
            return
        groups = defaultdict(list)
        for i in ids:
            path = self.atoms[i]["path"]
            groups[path[depth] if depth < len(path) else ""].append(i)
        if len(groups) > 1 and all("[" in name for name in groups):
            labels = sorted(groups)
            op = self.library.catalog["models"][labels[0].split("[")[0]]["glyph"]["operator"]
            parts = [groups[t] for t in labels]
            if self.atoms[parts[0][0]]["path"][depth + 1] == "冂":
                op = "⿵"
            if op in "⿰⿲⿱⿳":
                self._aligned(op, parts, b, depth, mask)
            else:
                self._surrounding(op, parts, b, depth, mask)
            return
        # Unseen basic component. Map the longest known subsequences using
        # skeleton extents, falling back to stroke name for unseen origins.
        points = [np.array(self.atoms[i]["points"], float) for i in ids]
        frame = box(np.vstack(points))
        frame[0] -= 4
        frame[1] += 4
        pos = 0
        while pos < len(ids):
            # If a full template left a stroke empty, force a proper subspan.
            stop = len(ids) - int(
                self.mode == Mode.SUBSPANS and depth == 0 and pos == 0 and len(ids) > 1
            )
            while stop > pos + 1 and not available(
                self.key(ids[pos:stop]), self.char, ids[pos:stop]
            ):
                stop -= 1
            sub = box(fit(np.vstack(points[pos:stop]), frame, b))
            pad = np.maximum(12, (58 - (sub[1] - sub[0])) / 2)
            sub = np.clip(sub + np.array([-pad, pad]), b[0], b[1])
            self.emit(ids[pos:stop], sub, mask, True)
            pos = stop

    def _aligned(self, op, parts, b, depth, mask):
        axis = int(op in "⿱⿳")
        if axis:
            parts.reverse()
        start, end = b[:, axis]
        span = end - start
        weights = np.array([len(part) ** 0.52 for part in parts])
        projection = mask.sum(axis=axis) / 255
        grid = np.arange(len(projection)) / 0.375 - 110 * axis
        edges = operand_edges(start, end, weights, grid, projection, self.mode)
        for t, part in enumerate(parts):
            sub = b.copy()
            sub[:, axis] = edges[t : t + 2]
            # Low-density valleys may still have crossing diagonals on either side.
            # Expand into a neighbouring operand only if the cut touches ink.
            cut = edges[t] if t else edges[t + 1]
            if (
                self.mode in (Mode.EXPAND, Mode.BROAD)
                and projection[int((cut + 110 * axis) * 0.375)] > 3
            ):
                sub[0, axis] = max(
                    start, sub[0, axis] - span * (0.105 if self.mode == Mode.EXPAND else 0.17)
                )
                sub[1, axis] = min(
                    end, sub[1, axis] + span * (0.105 if self.mode == Mode.EXPAND else 0.17)
                )
            sub = tight(mask, sub)
            self.visit(part, sub, depth + 1, mask, True)

    def _surrounding(self, op, parts, b, depth, mask):
        # Surrounding components can be discontinuous in writing order.
        for j, part in enumerate(parts):
            if j == 0:
                sub = tight(mask, b)
            else:
                rect = {
                    "⿵": (0.17, 0.08, 0.83, 0.79),
                    "⿸": (0.23, 0, 1, 0.78),
                    "⿺": (0.22, 0.18, 1, 1),
                    "⿹": (0, 0, 0.78, 0.77),
                    "⿷": (0.27, 0.16, 0.94, 0.84),
                    "⿻": (0, 0, 1, 1),
                }.get(op, (0.19, 0.16, 0.81, 0.84))
                sub = b[0] + np.array(rect).reshape(2, 2) * (b[1] - b[0])
            self.visit(part, sub, depth + 1, mask, True)

    def _direct(self, ids, strict):
        """Constrain only the proven operands, then fit the remainder by order."""
        if self.mode >= Mode.DETACHED_FRAME:
            raise ValueError("cannot change the direct operand layout")
        remainder = ids.copy()
        rest = self.ink
        for operand in strict:
            group = operand.ids
            region = operand.region
            b = np.array(region.bounds).reshape(2, 2)
            mask = region_mask(region)
            (err, c, i), first = pick(
                self.key(group),
                b,
                mask,
                self.avoid,
                self.char,
                slots=group,
                candidates=operand.pool,
            )
            self.plans.append((group, b, err, c, i, first))
            remainder = [j for j in remainder if j not in group]
            rest = rest.difference(region)
        if remainder:
            if rest.is_empty:
                raise ValueError("missing other operand")
            mask = region_mask(rest)
            self.visit(remainder, np.array(rest.bounds).reshape(2, 2), 1, mask)
        return self.plans, {}

    def _detached(self, ids):
        from songti.cut.regions.native_regions import restore
        from songti.cut.retrieval.components import detached_layout

        groups = detached_layout(self.char, self.atoms, self.library.catalog["models"], self.ink)
        if not groups and self.ink.geom_type != "MultiPolygon":
            raise ValueError("no detached layout")
        for group, region in groups or [(ids, self.ink)]:
            native = restore([self.sequence[i][0] for i in group], region)
            if native:
                # The original crossings supply exact boxes. Retrieve each
                # guide in that box, avoiding a donor's unrelated placement.
                for i, part in zip(group, native, strict=True):
                    mask = raster([np.asarray(part.exterior.coords) + [0, 110]])
                    self.emit([i], np.array(part.bounds).reshape(2, 2), mask, False)
                continue
            if not groups:
                raise ValueError("no detached layout")
            mask = region_mask(region)
            b = np.array(region.bounds).reshape(2, 2)
            pool = list(eligible(indexed(self.key(group)), self.char, group))
            if not pool:
                raise ValueError("no independent template")
            standalone = [(c, i) for c, i in pool if len(seq(c)) == len(group)]
            if standalone and len(group) == 2:
                pool = standalone
            if len(pool) > 200:
                pool = choices(self.key(group), self.char, group) + standalone
            (err, c, i), first = pick(
                self.key(group), b, mask, self.avoid, self.char, slots=group, candidates=pool
            )
            self.plans.append((group, b, err, c, i, first))
        return self.plans, {}

    def _interleaved(self, frame):
        glyph = self.library.catalog["models"][self.char]["glyph"]
        rows = inserted_rows(self.ink, self.atoms, glyph, self.char)
        if rows:
            outer, inner, low, high = rows
            self.visit(outer, frame, 1, self.native.mask)
            sub = frame.copy()
            sub[:, 1] = low, high
            self.visit(inner, sub, 1, self.native.mask)
            return True
        regions = interleaved_regions(
            self.ink, self.atoms, self.library.catalog["models"], self.char
        )
        if regions:
            for depth, (group, region) in zip((1, 2, 2), regions):
                mask = region_mask(region)
                self.visit(group, np.array(region.bounds).reshape(2, 2), depth, mask)
            return True
        return False

    def _partition(self, ids):
        glyph = self.library.catalog["models"][self.char]["glyph"]
        op = glyph.get("operator")
        if op not in ("⿰", "⿱"):
            raise ValueError("not a binary layout")
        groups = [
            [i for i in ids if self.atoms[i]["path"][0] == f"{self.char}[{slot}]"]
            for slot in range(2)
        ]
        if sum(map(len, groups)) != len(ids) or not all(
            g and available(self.key(g), self.char, g) for g in groups
        ):
            raise ValueError("no complete operand templates")
        candidates = []
        for pair in partitions(self.ink, op):
            trial = []
            for slot, (group, region) in enumerate(zip(groups, pair)):
                b = np.array(region.bounds).reshape(2, 2)
                mask = region_mask(region)
                context = op, slot, glyph["operandList"][slot]
                (err, c, i), first = pick(
                    self.key(group), b, mask, self.avoid, self.char, context, group
                )
                if region.geom_type == "MultiPolygon":
                    b = search(donor(c, i, len(group))[2], mask, b)
                    (err, c, i), first = pick(
                        self.key(group), b, mask, self.avoid, self.char, context, group
                    )
                if err > 0.24:
                    break
                trial.append((group, b, err, c, i, first))
            if len(trial) == 2:
                candidates.append(trial)
        if len(candidates) != 1:
            raise ValueError("no unique component partition")
        return candidates[0], {}

    def _frame(self, ids):
        found = detached_frame(self.ink)
        if not found:
            raise ValueError("ambiguous detached frame")
        parts, p, rest = found
        self.emit(ids[:3], np.array(p.bounds).reshape(2, 2), self.native.mask, False)
        fixed = {i: np.array(g.exterior.coords[:-1]) for i, g in enumerate(parts)}
        rest_mask = raster(
            [
                points + [0, 110]
                for points, g, *_ in self.native.loops
                if rest.intersects(g.boundary)
            ]
        )
        right = np.array(rest.bounds).reshape(2, 2)
        if (
            len(ids) == 5
            and rest.geom_type == "MultiPolygon"
            and len(rest.geoms) == 2
            and not any(q.interiors for q in rest.geoms)
            and self.sequence[3][0] in ("撇", "横折钩")
        ):
            pair = sorted(
                rest.geoms,
                key=lambda x: x.centroid.x if self.sequence[3][0] == "撇" else -x.area,
            )
            for slot, part in enumerate(pair, 3):
                self.emit([slot], np.array(part.bounds).reshape(2, 2), rest_mask, False)
                fixed[slot] = np.array(part.exterior.coords[:-1])
        else:
            self.visit(ids[3:], right, 1, rest_mask)
        return self.plans, fixed

    def _water(self, ids, frame):
        """Use detached left-side marks to constrain a three-stroke component."""
        if len(ids) <= 3 or not all("氵" in self.atoms[i]["path"] for i in range(3)):
            return None
        loops = self.native.loops
        dots = sorted(
            [
                loop
                for loop in loops
                if loop.polygon.bounds[0] < 170
                and loop.polygon.bounds[2] < 350
                and loop.polygon.bounds[1] > 390
            ],
            key=lambda loop: -loop.polygon.centroid.y,
        )[:2]
        other = [loop for loop in loops if all(loop is not d for d in dots)]
        if len(dots) != 2 or not other:
            return None
        rising = min(
            other,
            key=lambda loop: loop.polygon.bounds[0] + (500 if loop.polygon.bounds[3] < 400 else 0),
        )
        water = dots + ([rising] if rising.polygon.bounds[2] < 470 else [])
        rest = [loop for loop in loops if all(loop is not d for d in water)]
        if not rest:
            return None
        fixed = {i: loop.points for i, loop in enumerate(water)}
        left = box(np.vstack(list(fixed.values())))
        right = np.array(shape(rest).bounds).reshape(2, 2)
        if len(water) == 2:
            left[0, 1] = frame[0, 1]
            left[1, 0] = max(left[1, 0], frame[0, 0] + 0.29 * np.ptp(frame[:, 0]))
            right[0, 0] = left[1, 0] - 0.09 * np.ptp(frame[:, 0])
        self.emit(ids[:3], left, self.native.mask, False)
        depth = 1 if self.atoms[0]["path"][0] != self.atoms[3]["path"][0] else 0
        self.visit(ids[3:], right, depth, raster([loop.points + [0, 110] for loop in rest]))
        return self.plans, fixed
