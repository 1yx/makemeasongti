"""Reconcile geometrically interchanged pen roles after fitting.

Repeated marks can have equal shape cost at several slots. Use the structural
skeleton already provided to the *generator* to recover the relative order of
parallel runs or two neighbouring bands. Move a boundary together with its
directed track. Ambiguous orders stay as drawn and still require inspection.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from itertools import combinations

from songti.geometry import parse, shape

Point = tuple[float, float]
Line = list[Point]


def extent(line: Line, axis: int) -> tuple[float, float]:
    values = [p[axis] for p in line]
    return min(values), max(values)


def center(line: Line, axis: int) -> float:
    low, high = extent(line, axis)
    return (low + high) / 2


def transverse_order(a: Line, b: Line, along: int, em: float) -> float:
    """Signed displacement of parallel runs with substantial axial overlap."""
    l0, r0 = extent(a, along)
    l1, r1 = extent(b, along)
    width = min(r0 - l0, r1 - l1)
    if width < 0.04 * em or min(r0, r1) - max(l0, l1) < 0.45 * width:
        return 0
    for line, span in ((a, r0 - l0), (b, r1 - l1)):
        low, high = extent(line, 1 - along)
        if span < 2.2 * (high - low):
            return 0
    offset = center(a, 1 - along) - center(b, 1 - along)
    return offset if abs(offset) > 0.024 * em else 0


def parallel_inversions(atoms: list[dict], tracks: list[Line]):
    """Compare like marks in one leaf component, never across an enclosure."""
    peers = defaultdict(list)
    for slot, atom in enumerate(atoms):
        peers[tuple(atom["path"]), atom["feature"]].append(slot)
    for (_, name), slots in peers.items():
        for i, j in combinations(slots, 2):
            a, b = atoms[i]["points"], atoms[j]["points"]
            x, y = tracks[i], tracks[j]
            if name in ("横", "竖"):
                along = int(name == "竖")
                if transverse_order(a, b, along, 100) * transverse_order(x, y, along, 1024) < 0:
                    yield i, j
            elif name == "点":
                # Two dots on the same axis with a clear gap between them.
                for axis in (0, 1):
                    step = center(a, axis) - center(b, axis)
                    delta = center(x, axis) - center(y, axis)
                    if (
                        step * delta < 0
                        and abs(step) >= 10
                        and abs(delta) >= 100
                        and abs(center(a, 1 - axis) - center(b, 1 - axis)) < 0.35 * abs(step)
                        and abs(center(x, 1 - axis) - center(y, 1 - axis)) < 0.35 * abs(delta)
                    ):
                        yield i, j


def band_inversion(atoms: list[dict], tracks: list[Line], layout: dict, strokes: list[str]):
    """A single exchange must restore separation of the two sibling bands."""
    operator = layout.get("operator")
    if operator not in ("⿰", "⿱") or layout.get("order"):
        return
    groups = defaultdict(list)
    for slot, atom in enumerate(atoms):
        groups[atom["path"][0]].append(slot)
    if len(groups) != 2 or min(map(len, groups.values())) < 2:
        return
    left, right = groups.values()
    axis = int(operator == "⿱")
    sign = -1 if axis else 1
    expected = [sign * center(atom["points"], axis) for atom in atoms]
    if max(expected[i] for i in left) > min(expected[i] for i in right):
        return
    actual = [sign * center(line, axis) for line in tracks]
    high, low = max(left, key=actual.__getitem__), min(right, key=actual.__getitem__)
    if atoms[high]["feature"] != atoms[low]["feature"] or actual[high] - actual[low] < 22:
        return
    # Keep a margin around the new divider. Other interleaved strokes are
    # evidence against the assumption of a pair of separate bands.
    end = max(actual[i] for i in left if i != high)
    start = min(actual[i] for i in right if i != low)
    if max(end, actual[low]) + 8 >= min(start, actual[high]):
        return
    # A stroke joined to a rail in its current band cannot be moved away
    # solely because its centre falls on the opposite side of the divider.
    for slot, group in ((high, left), (low, right)):
        part = shape(parse(strokes[slot]))
        if part.is_empty or any(
            part.distance(shape(parse(strokes[i]))) < 0.01 for i in group if i != slot
        ):
            return
    yield high, low


def align_roles(atoms: list[dict], layout: dict, strokes: list[str], tracks: list[Line]) -> list:
    """Swap each unambiguous pair in place. Return one-based original slots."""
    if not len(atoms) == len(strokes) == len(tracks):
        raise ValueError("Structure and drawing have different sizes")
    pairs = [*parallel_inversions(atoms, tracks), *band_inversion(atoms, tracks, layout, strokes)]
    counts = Counter(i for pair in pairs for i in pair)
    changes = []
    for i, j in pairs:
        if counts[i] == counts[j] == 1:
            strokes[i], strokes[j] = strokes[j], strokes[i]
            tracks[i], tracks[j] = tracks[j], tracks[i]
            changes.append([i + 1, j + 1])
    return changes
