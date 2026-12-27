"""Propose local corrections using only path geometry and source ink."""

from __future__ import annotations

from itertools import combinations

from songti.cut.joins.intersecting_stems import restore
from songti.repair import boundary, branches, bridges, caps, inside, landing, necks, rows, shoulders
from songti.repair.contact import on_neighbors
from songti.repair.corner_assignments import proposals
from songti.repair.retrace import trim_return
from songti.repair.shapes import poly
from songti.repair.stepped_caps import rebuild as join_caps


def retrace(glyph, ink):
    events = []
    outlines = []
    for i, path in enumerate(glyph["strokes"], 1):
        outline, removed = trim_return(path)
        if removed:
            events.append(dict(kind="移除原路折返的边", strokes=[i], removed=removed))
        outlines.append(outline)
    return dict(glyph, strokes=outlines), events


def polygon_path(part):
    ring = list(part.exterior.coords)[:-1]
    return "M " + " L ".join(f"{x:.10g} {y:.10g}" for x, y in ring) + " Z"


def stems(glyph, ink):
    """Propose changes only where the ownership of a stem or cap moves."""
    old = list(map(poly, glyph["strokes"]))
    new, events = restore(old)
    new, corners = proposals(new, glyph["medians"])
    events.extend(corners)
    if not events:
        return glyph, []
    paths = [
        polygon_path(b) if a is not b else original
        for original, a, b in zip(glyph["strokes"], old, new, strict=True)
    ]
    return dict(glyph, strokes=paths), events


def adjacent(glyph, ink):
    parts = list(map(poly, glyph["strokes"]))
    pairs = [
        (i + 1, j + 1)
        for i, j in combinations(range(len(parts)), 2)
        if parts[i].distance(parts[j]) <= 0.01
    ]
    updated, events = on_neighbors(glyph, pairs)
    paths = [updated.get(i, path) for i, path in enumerate(glyph["strokes"], 1)]
    return dict(glyph, strokes=paths), events


PASSES = {
    "retrace": retrace,
    "stems": stems,
    "adjacent": adjacent,
    "caps": caps.rebuild,
    "boundary": boundary.rebuild,
    "necks": necks.rebuild,
    "landing": landing.rebuild,
    "inside": inside.rebuild,
    "branches": branches.rebuild,
    "shoulders": shoulders.rebuild,
    "bridges": bridges.rebuild,
    "rows": rows.rebuild,
    "stepped-caps": join_caps,
}

DEFAULT = "retrace,stems,inside,branches,shoulders,bridges,rows,stepped-caps"


def propose(glyph: dict, ink: str, passes: list[str]) -> tuple[dict, list]:
    """No identifier, pen number or previous verdict is passed as a selector."""
    current = {k: glyph[k] for k in ("strokes", "medians")}
    changes = []
    for name in passes:
        candidate, events = PASSES[name](current, ink)
        if current != candidate:
            changes.append(dict(method=name, events=events))
            current = candidate
    return dict(char=glyph["char"], strokes=current["strokes"], medians=current["medians"]), changes
