"""Evaluate the reverse check on frozen candidates, excluding each batch from its bank."""

import json
import sys
from collections import Counter
from pathlib import Path

from compare import mask, measure, read

sys.path.insert(0, str(Path("engine").resolve()))
from shape_guard import train, model, inspect_shapes
from outlines import parse, shape
from ownership import inspect


def evaluate(base, excluded):
    samples = train(set(excluded))
    banks = model(samples)
    assert not any(c in excluded for group in samples.values() for c, *_ in group)
    counts = Counter()
    findings = []
    chars = read(base / "summary.json")["targets"]
    assert set(chars) <= set(excluded)
    for k in chars:
        g = read(base / f"glyphs/{k}.json")
        d = read(base / f"detail/{k}.json")
        ps = [shape(parse(s)) for s in g["strokes"]]
        rows = inspect_shapes(d["names"], ps, banks)
        hits = inspect(d["names"], ps)[1]
        label = Path(f"data/reviews/{ord(k):x}.json")
        ref = Path(f"data/confirmed/{k}.json")
        if not ref.exists():
            ref = Path(f"data/reviewed/{k}.json")
        truth = None
        if label.exists() and read(label).get("confirmed") and ref.exists():
            t = read(ref)
            truth = measure(g, t, [mask(s) for s in t["strokes"]])
        for i, r in enumerate(rows):
            counts["total"] += 1
            counts["supported"] += int(r["supported"])
            counts["with_sample"] += int("distance" in r)
            bad = truth is not None and truth["iou"][i] < 0.90
            if truth is not None:
                counts["graded"] += 1
                counts["below_threshold"] += int(bad)
            if r["suspect"]:
                counts["flagged"] += 1
                counts[
                    "unconfirmed"
                    if truth is None
                    else "hit"
                    if bad
                    else "within_threshold"
                ] += 1
        if hits or any(r["suspect"] for r in rows):
            findings.append(
                dict(char=k, checks=[r for r in rows if r["suspect"]], ownership=hits)
            )
    return dict(
        source=str(base),
        samples={n: len(q) for n, q in samples.items()},
        counts=counts,
        findings=findings,
    )


if __name__ == "__main__":
    results = {}
    for name, excluded in [
        ("gsc1_recut", read("build/gsc1/plan.json")["chars"]),
        ("ownership500", Path("fixtures/blind.txt").read_text().strip()),
        ("ownership52", Path("fixtures/water.txt").read_text().strip()),
    ]:
        results[name] = evaluate(Path("build") / name, excluded)
        print(name, results[name]["counts"], flush=True)
    Path("reports/shape-guard.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2)
    )
