"""Apply the same junction cut to saved drawings without flattening their curves."""

from songti.cut.joins.stepped_caps import stepped_caps
from songti.repair.edges import end, from_edges, line_to, segments, within
from songti.repair.shapes import poly


def rebuild(glyph, ink):
    paths = glyph["strokes"].copy()
    parts = list(map(poly, paths))
    events = []
    for cap in stepped_caps(parts, poly(ink)):
        i = cap.stem
        if " M " in paths[i]:
            continue
        # Replace just the two straight vertices. Preserve the remaining
        # Bézier data and any subdivision that already marks the anchor.
        edges = segments(paths[i])
        if not set(cap.ledge) <= {end(e) for e in edges if e[0] == "L"}:
            continue
        keep = []
        add_anchor = cap.anchor not in {end(e) for e in edges}
        for e in edges:
            if end(e) not in cap.ledge:
                keep.append(e)
            elif add_anchor:
                keep.append(line_to(cap.anchor))
                add_anchor = False
        candidate = from_edges(keep)
        if (poly(candidate) ^ cap.outline).area > 0.001:
            continue
        if not within([candidate], [glyph["medians"][i]]):
            continue
        paths[i] = candidate
        events.append(cap.note())
    return dict(glyph, strokes=paths), events
