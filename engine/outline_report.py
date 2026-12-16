"""Offline view of split decisions, including candidates withheld from finalization."""

import json
from pathlib import Path
from engine.admission import read, production_seeds, templates, vetoes


def report(out, chars, excluded):
    examples = []
    data = Path("data")
    seeds = None
    for k in chars:
        f = out / "detail" / f"{k}.json"
        if not f.exists():
            continue
        d = read(f)
        gate = d.get("outline_gate")
        if not gate:
            continue
        if seeds is None:
            seeds = (
                templates(data, excluded)
                if excluded
                else production_seeds(data, vetoes(data))
            )
        strokes = (
            d.get("review_outlines") or read(out / "glyphs" / f"{k}.json")["strokes"]
        )
        refs = []
        for r in gate["checks"]:
            seed = seeds.get(r.get("reference"))
            refs.append(read(seed[0])["strokes"][r["slot"] - 1] if seed else None)
        examples.append(dict(k=k, strokes=strokes, refs=refs, **gate))
    if examples:
        payload = json.dumps(
            examples, ensure_ascii=False, separators=(",", ":")
        ).replace("</", "<\\/")
        (out / "outlines.html").write_text(
            Path("engine/outline_report.html")
            .read_text()
            .replace("OUTLINE_DATA", payload)
        )
