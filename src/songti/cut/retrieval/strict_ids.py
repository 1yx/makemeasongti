"""Opt-in P0 experiment. Only native geometry may supply target dimensions."""

from dataclasses import dataclass

import numpy as np
from shapely.ops import unary_union

from songti.cut.library import active_library
from songti.cut.regions.frame import detached_frame
from songti.cut.retrieval.attached_bars import attached
from songti.cut.retrieval.bars import detached_crossings
from songti.cut.retrieval.components import direct_slot


@dataclass
class Operand:
    ids: list
    region: object
    pool: list
    vectors: list
    terminal: int | None = None
    native: list | None = None


def independent_parts(ink, region, names, atoms):
    """Return ordered, complete native strokes or abstain before donor lookup."""
    if names == ["竖", "横折", "横"]:
        frame = detached_frame(ink)
        if frame and frame[1].equals(region):
            return frame[0]
    cross = detached_crossings(region, np.array(region.bounds), names)
    if cross and cross[0].equals(region):
        return cross[1]
    pieces = list(getattr(region, "geoms", [region]))
    if len(pieces) != len(names) or any(p.interiors for p in pieces):
        return
    if len(pieces) == 1:
        return pieces

    # Detached marks only. Require an unambiguous one-to-one correspondence
    # between the native outlines and the IDS stroke positions.
    def relative(bounds):
        lo, hi = bounds[:, :2], bounds[:, 2:]
        return ((lo + hi) / 2 - lo.min(0)) / np.maximum(hi.max(0) - lo.min(0), 0.01)

    paths = [np.asarray(a["points"]) for a in atoms]
    centers = relative(np.array([np.r_[p.min(0), p.max(0)] for p in paths]))
    native = relative(np.array([p.bounds for p in pieces]))
    # A stack of marks may share one skeleton x (or y) despite unequal
    # side bearings. Require the same strict order along the other axis.
    for axis in (0, 1):
        if (
            np.ptp(centers[:, 1 - axis]) < 0.05
            and np.ptp(native[:, 1 - axis]) < 0.4
            and np.min(np.diff(np.sort(centers[:, axis]))) > 0.15
            and np.min(np.diff(np.sort(native[:, axis]))) > 0.15
        ):
            return [
                pieces[i]
                for i in np.argsort(native[:, axis])[np.argsort(np.argsort(centers[:, axis]))]
            ]
    costs = np.linalg.norm(centers[:, None] - native, axis=2)
    indices = costs.argmin(1)
    nearest, second = np.sort(costs, axis=1)[:, :2].T
    if len(set(indices)) == len(names) and nearest.max() < 0.22 and (second - nearest).min() > 0.08:
        return [pieces[i] for i in indices]


def regions(ink, operator, slot, names):
    """Separated pieces in an outer IDS slot, plus interleaved detached frames."""
    count = len(names)
    # A full set of native crossings supplies stronger evidence when
    # bounding boxes interleave, even though the ink is disconnected.
    overlap = 0.35 if count >= 3 and names == ["横"] * (count - 1) + ["竖"] else 0.25
    axis = int(operator == "⿱")
    reverse = bool(slot) != bool(axis)
    pieces = sorted(ink.geoms, key=lambda p: p.centroid.coords[0][axis], reverse=reverse)
    for n in sorted({1, count}):
        if n >= len(pieces):
            continue
        part, rest = unary_union(pieces[:n]), unary_union(pieces[n:])
        low, high = (rest, part) if reverse else (part, rest)
        span = ink.bounds[axis + 2] - ink.bounds[axis]
        if (
            high.bounds[axis] - low.bounds[axis] >= 0.12 * span
            and high.bounds[axis + 2] - low.bounds[axis + 2] >= 0.12 * span
            and low.bounds[axis + 2] - high.bounds[axis] <= overlap * span
        ):
            yield part


def hidden_axes(i, terminal, vector):
    if i != terminal:
        return set()
    return {2, 4} if vector[4] == "有" and vector[2] == "无" else {4}


def compatible(target, source, terminal):
    if len(source) != len(target):
        return False
    for i, (a, b) in enumerate(zip(target, source)):
        if not b or len(b) != 5:
            return False
        # A single proven terminal contact can change coverage. Only an
        # actually occluded, absent serif is unobservable.
        mask = hidden_axes(i, terminal, a)
        if any(a[j] != b[j] for j in range(5) if j not in mask):
            return False
    return True


def prepare(k, transfer):
    t = transfer
    models = active_library().catalog["models"]
    glyph = models[k]["glyph"]
    op = glyph.get("operator")
    if op not in ("⿱", "⿰") or glyph.get("order") or not active_library().outline:
        return []
    ink = t.shape(
        t.parse(t.read(active_library().data / "font-inputs" / f"{ord(k):x}.json")["path"])
    )

    atoms = active_library().structures[k]
    seq = t.seq(k)
    operands = []
    for slot, component in enumerate(glyph["operandList"]):
        ids = [i for i, a in enumerate(atoms) if a["path"][0] == f"{k}[{slot}]"]
        if not ids:
            return []
        key = tuple(seq[i] for i in ids)
        names = [s[0] for s in key]
        found = []
        for region in regions(ink, op, slot, names) if ink.geom_type == "MultiPolygon" else ():
            parts = independent_parts(ink, region, names, [atoms[i] for i in ids])
            if parts:
                found.append((region, parts, None))
        if op == "⿰" and slot == 0:
            found.extend(attached(ink, names))
        if len(found) != 1:
            continue
        region, parts, terminal = found[0]
        vectors, _ = active_library().outline.classify(key, parts)
        if not all(vectors):
            continue
        pool = [
            (c, j)
            for c, j in active_library().sources.get(key, ())
            if c != k
            and not models[c]["glyph"].get("order")
            and direct_slot(models, c, j, op, slot, component, len(ids), len(t.seq(c)))
            and compatible(vectors, active_library().outline.vectors[c][j : j + len(ids)], terminal)
        ]
        if pool:
            operands.append(
                Operand(
                    ids, region, pool, vectors, terminal, parts if terminal is not None else None
                )
            )
    if len(operands) == 2:
        a, b = operands
        if not a.region.disjoint(b.region) or not a.region.union(b.region).equals(ink):
            return []
    return operands


def confirmed(operands, result, gate):
    """A replacement or a changed five-axis vector invalidates the whole attempt."""
    for op in operands:
        slots = [i + 1 for i in op.ids]
        match = next((m for m in result[3] if m["slots"] == slots), None)
        if not match or (match["char"], match["source"] - 1) not in op.pool:
            return False
        for n, (i, v) in enumerate(zip(op.ids, op.vectors, strict=True)):
            check = gate["checks"][i]
            if set(check.get("class_drift", ())) - hidden_axes(n, op.terminal, v) or check[
                "subclass"
            ] != " · ".join(v):
                return False
            if op.native and result[0][i].symmetric_difference(op.native[n]).area > 0.01:
                return False
        if unary_union([result[0][i] for i in op.ids]).symmetric_difference(op.region).area > 0.01:
            return False
    return True
