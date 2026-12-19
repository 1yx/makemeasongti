"""Replay local checks on production outlines without changing the atlas."""

import json
from collections import Counter

from bench.design_rules import OUT, production
from engine.segment_checks import check

if __name__ == "__main__":
    counts = Counter()
    risks = {}
    for k, _, ps, ms, labels, _ in production():
        valid = [
            p.geom_type == "Polygon" and not p.interiors and not p.is_empty for p in ps
        ]
        ev, errors = check(
            [s[0] for s in labels], [s[1:] for s in labels], ps, ms, valid
        )
        counts["字"] += 1
        counts["笔"] += len(ps)
        counts["测量"] += sum("segments" in r for r in ev)
        counts["折"] += sum("bend" in r for r in ev)
        for i, error in errors.items():
            counts[error] += 1
            risks[k + str(i + 1)] = [labels[i][0], error, ev[i]]
    OUT.mkdir(exist_ok=True, parents=True)
    (OUT / "production.json").write_text(
        json.dumps({"counts": counts, "risks": risks}, ensure_ascii=False, indent=2)
    )
    print(counts)
