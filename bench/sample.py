"""Freeze the holdout before fitting. Keep rare layouts represented."""

import collections
import hashlib
import json
from pathlib import Path

models = json.load(open("data/catalog.json"))["models"]
water = Path("fixtures/water.txt").read_text().strip()
pool = collections.defaultdict(list)
for f in sorted(Path("data/reviews").glob("*.json")):
    r = json.loads(f.read_text())
    k = r.get("char")
    if r.get("decision") != "reviewed_pass" or not r.get("confirmed") or k in water:
        continue
    if (
        Path(f"data/reviewed/{k}.json").exists()
        and Path(f"data/font-inputs/{ord(k):x}.json").exists()
    ):
        pool[models[k]["glyph"].get("operator", "独")].append(k)
for group in pool.values():
    group.sort(key=lambda k: hashlib.sha256(("v2-1" + k).encode()).digest())
out = []
while len(out) < 500:
    assert any(pool.values())
    for op in sorted(pool):
        if pool[op] and len(out) < 500:
            out.append(pool[op].pop())
Path("fixtures/blind.txt").write_text("".join(out) + "\n")
print(collections.Counter(models[k]["glyph"].get("operator", "独") for k in out))
