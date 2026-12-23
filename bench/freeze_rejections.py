"""Freeze only hash-verified rejection sources. Retain earlier counterexamples."""
import json
from bench.rejected_report import CASES, DATA, read, rejected_paths
from engine.admission import donor_holds
from bench.rejected_suite import REJECTED_OUTLINES
from engine.rejected_layout import decision, fingerprint, geometry, signature


def freeze():
    pending = read(DATA / "dimension-reviews/dim3.json")["rejected"]
    records = read(DATA / "rejected/index.json")
    atlas = json.loads(
        (DATA / "candidates/stroke_atlas/atlas.js").read_text().split("=", 1)[1][:-1]
    )
    target = DATA / "rejected/versions.json"
    entries = read(target) if target.exists() else {}
    for k in sorted(donor_holds()):
        record = records.get(k)
        paths, lines = rejected_paths(k, record, atlas, pending, with_lines=True)
        versions = []
        if record:
            versions.append(record["glyph_sha256"])
        if k in pending:
            versions.append(pending[k])
        pin = decision(paths, CASES.get(k, []), lines)
        for version in versions:
            entries.setdefault(k, {})[version] = pin
        # Later manual reports can identify another bad version of a single slot.
        additional = REJECTED_OUTLINES.get(k, {})
        if additional:
            strokes = {i: signature(geometry([path])) for i, path in additional.items()}
            entries[k]["strokes-" + fingerprint(strokes)] = dict(
                layout=None, count=len(paths), strokes=strokes, medians={})
    tmp = target.with_suffix(".tmp")
    tmp.write_text(json.dumps(entries, ensure_ascii=False, indent=2, sort_keys=True) + "\n")
    tmp.replace(target)


if __name__ == "__main__":
    freeze()
