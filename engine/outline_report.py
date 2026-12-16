"""Offline view of split decisions, including candidates withheld from finalization."""

import json
from pathlib import Path
from engine.admission import read


def report(out, chars, excluded):
    examples = []
    for k in chars:
        f = out / "detail" / f"{k}.json"
        if not f.exists():
            continue
        d = read(f)
        gate = d.get("outline_gate")
        if not gate:
            continue
        strokes = (
            d.get("review_outlines") or read(out / "glyphs" / f"{k}.json")["strokes"]
        )
        examples.append(dict(k=k, strokes=strokes, **gate))
    if examples:
        payload = json.dumps(
            examples, ensure_ascii=False, separators=(",", ":")
        ).replace("</", "<\\/")
        (out / "outlines.html").write_text(
            Path("engine/outline_report.html")
            .read_text()
            .replace("/* CONTOUR_SVG */", Path("engine/contour_svg.js").read_text())
            .replace("OUTLINE_DATA", payload)
        )
