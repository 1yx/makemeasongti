"""Shard by glyph for the local browser. Keep large derived files out of Git."""

from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from bench.horizontal_edges import DEST, dump
from engine.admission import read

from .assessment import assessed, eligible
from .distribution import MIN_CHARS

SITE = Path("bench/geometry_steps")
BATCH = 12


def publish(snapshot):
    root = SITE / "edges"
    root.mkdir(exist_ok=True)
    rows = defaultdict(list)
    missing = []
    chars = {}
    totals = Counter()
    batch = []
    with TemporaryDirectory(dir=root) as tmp:
        stage = Path(tmp)
        for doc in assessed():
            char = doc["char"]
            if "strokes" not in doc:
                missing.append(char)
                continue
            pos = len(chars)
            chars[char] = pos
            for i, r in enumerate(doc["strokes"], 1):
                key = (r["name"], *r["five"])
                count = len(r["edges"])
                rows[key].append(
                    [
                        char,
                        i,
                        count,
                        r["status"],
                        eligible(doc, r),
                        doc["state"],
                        r["notes"],
                    ]
                )
                totals[r["status"]] += 1
                totals["总边数"] += count
                totals["未拆出"] += not count
                totals["通过稿笔数"] += doc["state"] == "通过"
            batch.append(doc)
            if len(batch) == BATCH:
                dump(stage / f"{pos // BATCH}.json", batch)
                batch = []
        if batch:
            dump(stage / f"{pos // BATCH}.json", batch)
        groups = []
        for j, (key, items) in enumerate(
            sorted(rows.items(), key=lambda p: -len(p[1]))
        ):
            counts = Counter(x[2] for x in items)
            hist = Counter(x[3] for x in items)
            refs = Counter(x[2] for x in items if x[4])
            dominant = (refs or counts).most_common(1)[0][0]
            best = min(
                range(len(items)),
                key=lambda i: (
                    not items[i][4],
                    items[i][2] != dominant,
                    items[i][3] != "测项符合",
                    items[i][3] == "几何疑点",
                    len(items[i][6]),
                ),
            )
            groups.append(
                {
                    "name": key[0],
                    "five": key[1:],
                    "counts": counts,
                    "states": hist,
                    "total": len(items),
                    "passed": sum(x[5] == "通过" for x in items),
                    "refs": refs,
                    "best": best,
                }
            )
            dump(stage / f"g{j}.json", items)
        index = {
            "snapshot": snapshot.name,
            "updated": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "groups": groups,
            "totals": totals,
            "missing": missing,
            "chars": chars,
            "batch": BATCH,
            "min": MIN_CHARS,
            "cap": read(DEST / "index.json")["stats"]["upper"],
        }
        for file in stage.iterdir():
            file.replace(root / file.name)
        dump(stage / "index.json", index)
        (stage / "index.json").replace(root / "index.json")
    print(len(chars), len(missing), len(groups), totals, flush=True)
