"""Spatial hypotheses for two IDS operands with a detached ink region."""

import numpy as np
from shapely.ops import unary_union

from songti.cut.projection import ProjectionMode as Mode


def operand_edges(start, end, weights, grid, projection, mode):
    """Split ordered operands along projection valleys inside their parent."""
    span = end - start
    if span <= 0:
        raise ValueError("empty operand frame")
    ratios = np.cumsum(weights)[:-1] / np.sum(weights)
    centers = start + span * ratios * (0.74 if mode == Mode.COMPONENTS else 1.0)
    edges = [start]
    for center in centers:
        valid = (abs(grid - center) < span * 0.16) & (grid > edges[-1] + 0.12 * span)
        cost = projection + ((grid - center) / span) ** 2 * 850
        edges.append(grid[np.where(valid, cost, np.inf).argmin()] if valid.any() else center)
    edges.append(end)
    if all(a < b for a, b in zip(edges, edges[1:])):
        return edges

    # For a narrow middle operand the first valley can overshoot the next
    # center. Refit both cuts within disjoint windows, preserving IDS order.
    anchors = [start, *centers, end]
    for i, center in enumerate(centers, 1):
        low = center - 0.4 * (center - anchors[i - 1])
        high = center + 0.4 * (anchors[i + 1] - center)
        valid = (grid >= low) & (grid <= high)
        cost = projection + ((grid - center) / span) ** 2 * 850
        edges[i] = grid[np.where(valid, cost, np.inf).argmin()] if valid.any() else center
    return edges


def partitions(ink, operator):
    # Glyph y grows upwards, while IDS lists the upper operand first.
    if operator not in ("⿱", "⿰") or ink.geom_type != "MultiPolygon":
        return
    axis = int(operator == "⿱")
    span = ink.bounds[axis + 2] - ink.bounds[axis]
    pieces = list(ink.geoms)
    for i, part in enumerate(pieces):
        if len(pieces) == 2 and i:
            break
        rest = unary_union(pieces[:i] + pieces[i + 1 :])
        low, high = sorted((part, rest), key=lambda g: g.centroid.coords[0][axis])
        # Allow interleaved bounding boxes, but require each operand to
        # own its outer edge and a meaningful extent along the split axis.
        if (
            high.bounds[axis] - low.bounds[axis] < span * 0.12
            or high.bounds[axis + 2] - low.bounds[axis + 2] < span * 0.12
            or low.bounds[axis + 2] - high.bounds[axis] > span * 0.25
        ):
            continue
        yield (high, low) if axis else (low, high)


def direct_slot(models, char, start, operator, slot, component, length, count):
    glyph = models[char]["glyph"]
    return (
        glyph.get("operator") == operator
        and glyph["operandList"][slot] == component
        and (start == 0 if slot == 0 else start + length == count)
    )


def detached_layout(key, atoms, models, ink):
    """Resolve detached operands before matching stroke-order spans."""
    if ink.geom_type != "MultiPolygon":
        return

    def divide(label, ids, pieces, depth):
        glyph = models[label]["glyph"]
        op = glyph.get("operator")
        if len(pieces) < 2 or op not in ("⿺", "⿸", "⿵", "⿰"):
            return [(ids, unary_union(pieces))]
        groups = [
            [i for i in ids if atoms[i]["path"][depth : depth + 1] == [f"{label}[{n}]"]]
            for n in range(2)
        ]
        if not all(groups) or sum(map(len, groups)) != len(ids):
            return [(ids, unary_union(pieces))]
        a, b = glyph["operandList"]
        pieces = sorted(pieces, key=lambda p: p.bounds[0])
        cut = 1
        if op == "⿸" and len(pieces) > 2:
            # An upper-left enclosure can itself contain detached strokes.
            cut = len(pieces) - 1 if len(groups[0]) > len(groups[1]) else 1
            pieces = sorted(pieces, key=lambda p: -p.bounds[3])
        return divide(a, groups[0], pieces[:cut], depth + 1) + divide(
            b, groups[1], pieces[cut:], depth + 1
        )

    groups = divide(key, list(range(len(atoms))), list(ink.geoms), 0)
    return groups if len(groups) > 1 else None
