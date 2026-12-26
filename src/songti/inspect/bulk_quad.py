"""Independent four-panel measurements from a frozen manifest of saved glyphs.

Run in the production workspace after screen.mjs. Only the final Song paths
and medians, reference strokes, standard labels and two font masks are used.
A typeface outline without per-stroke traces cannot establish stroke order.
"""

import json
from functools import lru_cache
from hashlib import sha256

from songti.geometry import parse, shape
from songti.inspect.quad_audit import compare_shape, decide, measure_quad
from songti.inspect.resources import source


@lru_cache(maxsize=1)
def reference():
    return source("labels.json"), source("traces.json")


def inspect(k, glyph, masks):
    g = json.loads(glyph)

    bitmap = json.loads(masks)
    if g.get("char") != k or len(g["strokes"]) != len(g["medians"]):
        raise ValueError(f"{k} 文件与清单或中线数量不符")
    labels, refs = reference()
    name, ident, lines, patched = refs.get(k, (None, None, None, False))
    polys = [shape(parse(path)) for path in g["strokes"]]
    seq = labels[k]["sequence"]
    stats = measure_quad(g, lines, bitmap["heiti"], polys, seq if len(seq) == len(polys) else ())
    if patched and lines is None:
        stats["kai_patch_mismatch"] = True
    issues = decide(stats)
    if stats.get("invalid"):
        kai = None
    else:
        kai = compare_shape(g["medians"], bitmap["kai"])
        if not kai:
            issues.append(
                dict(axis="structure", strokes=[], block=False, detail="缺少文楷结构对照")
            )
        else:
            kai["wenkai"] = kai.pop("heiti")
    return dict(
        sha256=sha256(glyph).hexdigest(),
        masks=sha256(masks).hexdigest(),
        reference=name,
        reference_sha256=ident,
        patched=patched,
        measurement=stats,
        wenkai=kai,
        issues=issues,
    )
