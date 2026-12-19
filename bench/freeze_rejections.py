"""Pin the geometry of verified rejected versions. Never read regenerated candidates."""

import json

from bench.rejected_report import CASES, DATA, read, rejected_paths
from engine.admission import donor_holds
from engine.outlines import parse, shape
from engine.rejected_layout import signature


def freeze():
    pending = read(DATA / "dimension-reviews/dim3.json")["rejected"]
    records = read(DATA / "rejected/index.json")
    atlas = json.loads(
        (DATA / "candidates/stroke_atlas/atlas.js").read_text().split("=", 1)[1][:-1]
    )
    entries = {}
    held = donor_holds()
    for k in CASES:
        if k not in held:
            continue
        paths = rejected_paths(k, records.get(k), atlas, pending)
        entries[k] = {
            "layout": signature([shape(parse(s)) for s in paths]),
            "version": records[k]["glyph_sha256"] if k in records else pending[k],
        }
    (DATA / "rejected/layouts.json").write_text(
        json.dumps(entries, ensure_ascii=False, indent=2) + "\n"
    )


if __name__ == "__main__":
    freeze()
