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


def detached_layout(key, atoms, models, ink):
    """Resolve detached operands before matching stroke-order spans."""
    if ink.geom_type != "MultiPolygon":
        return

    def divide(label, ids, pieces, depth):
        glyph = models[label]["glyph"]
        op = glyph.get("operator")
        if len(pieces) < 2 or op not in ("⿺", "⿸", "⿵", "⿰"):
            return [(ids, unary_union(pieces))]
        groups = [[i for i in ids if atoms[i]["path"][depth:depth+1] == [f"{label}[{n}]"]]
                  for n in range(2)]
        if not all(groups) or sum(map(len, groups)) != len(ids):
            return [(ids, unary_union(pieces))]
        a, b = glyph["operandList"]
        pieces = sorted(pieces, key=lambda p: p.bounds[0])
        cut = 1
        if op == "⿸" and len(pieces) > 2:
            # An upper-left enclosure can itself contain detached strokes.
            cut = len(pieces) - 1 if len(groups[0]) > len(groups[1]) else 1
            pieces = sorted(pieces, key=lambda p: -p.bounds[3])
        return (divide(a, groups[0], pieces[:cut], depth+1)
                + divide(b, groups[1], pieces[cut:], depth+1))

    groups = divide(key, list(range(len(atoms))), list(ink.geoms), 0)
    return groups if len(groups) > 1 else None
