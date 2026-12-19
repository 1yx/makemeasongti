"""Replay fingerprinted rejected cuts, without repairing them or borrowing new donors."""

import json
import sys
from collections import Counter
from pathlib import Path

from bench.rejected_report import CASES, DATA, read, rejected_paths
from engine.rejected_layout import rejected as rejected_layout
from engine.seam_review import audit, contact_risks
from engine.admission import templates
from engine.outline_gate import OutlineGate
from engine.outlines import parse, shape

sys.path.insert(0, str(Path("engine").resolve()))
from ownership import inspect


def replay(out):
    pending = read(DATA / "dimension-reviews/dim3.json")["rejected"]
    records = read(DATA / "rejected/index.json")
    catalog = read(DATA / "catalog.json")["characters"]
    atlas = json.loads(
        (DATA / "candidates/stroke_atlas/atlas.js").read_text().split("=", 1)[1][:-1]
    )
    gate = OutlineGate(out / "outline-bank.npz", "")

    def rejected():
        for k, focus in CASES.items():
            paths = rejected_paths(k, records.get(k), atlas, pending)
            folders = [DATA / "reviewed", Path("build/blind/glyphs")]
            folders.extend(
                DATA / "candidates" / s / "glyphs"
                for s in ("gsc1_quad3500", "gsc1_production")
            )
            folders.extend([DATA / "quad-templates", DATA / "confirmed"])
            glyph = next(
                (
                    g
                    for folder in folders
                    if (f := folder / f"{k}.json").exists()
                    and (g := read(f))["strokes"] == paths
                ),
                None,
            )
            if not glyph:
                raise ValueError("missing rejected version " + k)
            yield k, focus, glyph

    def confirmed():
        for k, (path, _, via) in templates(DATA, "").items():
            if k not in catalog or catalog[k]["tier"] != 1 or via != "human":
                continue
            if (
                path.parent.name == "reviewed"
                and read(DATA / "reviews" / f"{ord(k):x}.json")["decision"]
                != "reviewed_pass"
            ):
                continue
            glyph = read(path)
            yield k, list(range(1, len(glyph["strokes"]) + 1)), glyph

    for name, targets in [("negative", rejected()), ("positive", confirmed())]:
        rows = {}
        for k, focus, glyph in targets:
            paths = glyph["strokes"]
            seq = catalog[k]["sequence"]
            final = [shape(parse(s)) for s in paths]
            lines = glyph["medians"]
            ink = shape(parse(read(DATA / "font-inputs" / f"{ord(k):x}.json")["path"]))
            checks = gate.check(k, seq, final, [], lines, ink)
            before = [r["reason"] for r in checks]
            risks = inspect([s[0] for s in seq], final)[1]
            if any(before) and "笔画区域重复" not in before and not risks:
                for r, g, line in zip(checks, final, lines, strict=True):
                    gate.confirm_corners(
                        k, r["name"], r, g, line, ink, [p for p in final if p is not g]
                    )
            audit(checks, risks)
            audit(checks, contact_risks(final))
            rows[k] = {
                "focus": focus,
                "rejected_layout": rejected_layout(k, final),
                "before": before,
                "after": [r["reason"] for r in checks],
                "ownership": bool(risks),
            }
        (out / f"{name}.json").write_text(
            json.dumps(rows, ensure_ascii=False, indent=2)
        )
        print(
            len(rows),
            Counter((any(r["before"]), any(r["after"])) for r in rows.values()),
        )
        print(
            Counter(
                (bool(r["before"][i - 1]), bool(r["after"][i - 1]))
                for r in rows.values()
                for i in r["focus"]
            )
        )
        print(
            "changes",
            [
                k + str(j)
                for k, r in rows.items()
                for j, (a, b) in enumerate(zip(r["before"], r["after"]), 1)
                if a != b
            ],
        )


if __name__ == "__main__":
    replay(Path(sys.argv[1]))
