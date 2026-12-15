"""Spatial hypotheses for two IDS operands with a detached ink region."""

from shapely.ops import unary_union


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
