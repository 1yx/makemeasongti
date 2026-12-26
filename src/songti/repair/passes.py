"""Apply one family of local edits in order on a private working copy."""

from copy import deepcopy

from songti.repair.boundary import vertices
from songti.repair.curves import revise
from songti.repair.landing import exposed_arcs
from songti.repair.shapes import poly


def single_pass(glyph, ink, methods, *, prepare=None):
    result = deepcopy(glyph)
    base, cleanup = revise(glyph, ink, [])
    paths, tracks = base["strokes"], base["medians"]
    nodes = vertices(ink)
    arcs = exposed_arcs(ink)
    shapes = list(map(poly, paths))
    events = []
    changed = set()
    if prepare:
        prepare(glyph, paths, tracks, shapes, cleanup, arcs, changed, events)
    for method in methods:
        for index, path in enumerate(paths):
            if " M " in path:
                continue
            choice = method(index, paths, tracks, shapes, nodes, arcs)
            if not choice:
                continue
            updates, note = choice
            if any(" M " in paths[j] for j in updates):
                continue
            for j, (outline, line) in updates.items():
                paths[j], tracks[j], shapes[j] = outline, line, poly(outline)
                changed.add(j)
            events.append(note)
    # Cleanup is local to the modified strokes. Never rewrite untouched ink.
    for j in sorted(changed):
        result["strokes"][j] = paths[j]
        result["medians"][j] = tracks[j]
        if j + 1 in cleanup:
            events.append(dict(kind="复原原字轮廓", strokes=[j + 1], **cleanup[j + 1]))
    return result, events
