"""Recheck serialized output, independent of the template and repair logs."""

import json
import sys
from pathlib import Path

from outlines import parse, shape
from ownership import inspect
from ti_checks import apply_ti_checks
from shape_guard import apply_shape_verdict, inspect_shapes, load_bank


def audit(glyph, names):
    # Ignore subpixel restoration patches, not disjoint stroke regions.
    polys = [shape(parse(s)) for s in glyph["strokes"]]
    return inspect(names, polys)[1]


def apply_verdict(qa, hits):
    qa["ownership_checks"] = hits
    if not hits:
        return
    v = qa["verdict"]
    for field in ("blocking", "reasons"):
        if "stroke_ownership" not in v[field]:
            v[field].append("stroke_ownership")
    v["requires_review"] = True
    v["verdict"] = "needs_review"
    for item in hits:
        for stroke in item["strokes"]:
            if stroke not in v["suspect_strokes"]:
                v["suspect_strokes"].append(stroke)
            v["stroke_checks"].append(
                dict(stroke=stroke, rule=item["rule"], detail="相邻笔画归属不符")
            )
    v["suspect_strokes"].sort()


if __name__ == "__main__":
    banks = load_bank()
    base = Path(sys.argv[1])
    for char in sys.argv[2]:
        file = base / "detail" / f"{char}-qa.json"
        if not file.exists():
            continue
        qa = json.loads(file.read_text())
        d = json.loads((base / "detail" / f"{char}.json").read_text())
        names = d["names"]
        glyph = json.loads((base / "glyphs" / f"{char}.json").read_text())
        polys = [shape(parse(s)) for s in glyph["strokes"]]
        hits = inspect(names, polys)[1]
        apply_shape_verdict(qa, inspect_shapes(names, polys, banks, char))
        apply_verdict(qa, hits)
        apply_ti_checks(qa, d.get("ti_strategies", []), glyph["medians"], polys)
        file.write_text(json.dumps(qa, ensure_ascii=False, separators=(",", ":")))
        if hits:
            print(char, hits)
