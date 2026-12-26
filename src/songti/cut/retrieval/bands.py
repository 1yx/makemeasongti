"""Limit a pairing to disconnected operands when both ink and slot counts agree."""

from itertools import pairwise

from shapely.ops import unary_union


def _bands(groups, pieces, vertical):
    """Find cuts at whole component boundaries. None may split an island."""
    axis = int(vertical)
    pieces = sorted(pieces, key=lambda t: t[0].centroid.coords[0][axis], reverse=vertical)
    result = []
    start = 0
    for slots in groups:
        remaining = len(slots)
        stop = start
        while remaining > 0 and stop < len(pieces):
            remaining -= len(pieces[stop][1])
            stop += 1
        if remaining != 0:
            return None
        result.append(pieces[start:stop])
        start = stop
    if start != len(pieces):
        return None
    regions = [unary_union([p for p, _ in band]) for band in result]
    if vertical:
        regions.reverse()
    for low, high in pairwise(regions):
        # Terminals can extend into the adjacent band's box. Neither
        # band may swallow the other band's centre of mass.
        if (
            low.centroid.coords[0][axis] >= high.bounds[axis]
            or high.centroid.coords[0][axis] <= low.bounds[axis + 2]
        ):
            return None
    return result


def operand_blocks(key, atoms, models, ink, parts):
    """Yield matching subsets of skeleton slots and regions, in IDS order.

    Ink components are indivisible. Where the skeleton is incomplete,
    counts disagree or the boxes interleave, leave all pairings available.
    """
    slots, columns = list(range(len(atoms))), list(range(len(parts)))
    if ink.geom_type != "MultiPolygon":
        yield slots, columns
        return
    centres = [p.representative_point() for p in parts]
    pieces = [(p, [j for j, v in enumerate(centres) if p.contains(v)]) for p in ink.geoms]
    if not all(ids for _, ids in pieces) or sorted(j for _, ids in pieces for j in ids) != columns:
        yield slots, columns
        return

    def divide(label, ids, pieces, depth):
        glyph = models[label]["glyph"]
        op = glyph.get("operator")
        if op in ("⿰", "⿱", "⿲", "⿳") and len(pieces) >= len(glyph["operandList"]):
            names = glyph["operandList"]
            groups = [
                [i for i in ids if atoms[i]["path"][depth : depth + 1] == [f"{label}[{n}]"]]
                for n in range(len(names))
            ]
            if all(groups) and sum(map(len, groups)) == len(ids):
                bands = _bands(groups, pieces, op in ("⿱", "⿳"))
                if bands:
                    for child, group, band in zip(names, groups, bands, strict=True):
                        yield from divide(child, group, band, depth + 1)
                    return
        yield ids, [j for _, js in pieces for j in js]

    yield from divide(key, slots, pieces, 0)
