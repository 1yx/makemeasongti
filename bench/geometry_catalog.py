"""Compact illustrations for the 4428 guide, using the 4426 horizontal archive."""

import json
from pathlib import Path
from statistics import median

from engine.admission import read


def horizontal_catalog(root):
    index = read(root / "index.json")
    groups = index["groups"]
    excluded = set(index.get("links", {}).get("人工不通过", []))
    defects = index.get("links", {}).get("已确认字体 BUG", [])
    excluded.update(defects)
    # Pick an actual, typical example of the most frequent decomposition.
    # This is presentation only; keep all archived counts and decisions.
    wanted = {}
    candidates = [[] for _ in groups]
    for group_id, group in enumerate(groups):
        count = int(max(group["counts"], key=group["counts"].get))
        for key, position, n in group["items"]:
            if n == count and n and key not in excluded:
                wanted[position] = group_id, key
    batch = index["batch"]
    for file in sorted({p // batch for p in wanted}):
        for j, item in enumerate(read(root / f"{file}.json")):
            pos = file * batch + j
            if pos not in wanted:
                continue
            group_id, key = wanted[pos]
            _, _, serif, head, tail = groups[group_id]["features"]
            lower = item["lower"]
            # Prefer examples with clearly identified edges and contacts.
            contacts = {
                int(i)
                for i, hits in item["contacts"].items()
                if any(h["end"] - h["start"] > 0.99 and h["inside"] < 0.1 for h in hits)
            }
            score = int(head == "有" and lower + 1 not in contacts)
            score += int(tail == "有" and lower - 1 not in contacts)
            score += int(
                serif == "有"
                and tail == "无"
                and (not item["join"] or item["bow"] is None)
            )
            width = max(p[0] for s in item["parts"] for p in s) - min(
                p[0] for s in item["parts"] for p in s
            )
            shortest = min(m[2] for m in item["geometry"])
            candidates[group_id].append((score, shortest / width, key, pos))
    rows = []
    for group, choices in zip(groups, candidates, strict=True):
        mid = median(c[1] for c in choices)
        _, _, key, pos = min(choices, key=lambda c: (c[0], abs(c[1] - mid)))
        item = read(root / f"{pos // batch}.json")[pos % batch]
        rows.append(
            {
                "features": group["features"],
                "total": len(group["items"]),
                "counts": group["counts"],
                "key": key,
                "parts": item["parts"],
                "lower": item["lower"],
                "join": item["join"],
                "deviation": [v[1] for v in item["geometry"]],
                "covered": [
                    int(i)
                    for i, hits in item["contacts"].items()
                    if any(
                        h["end"] - h["start"] > 0.99 and h["inside"] < 0.1 for h in hits
                    )
                ],
            }
        )
    return {
        "name": "横",
        "fontBugs": defects,
        "groups": rows,
        "snapshot": index["snapshot"],
        "stats": {k: index["stats"][k] for k in ("upper", "used", "joinTolerance")},
    }


def publish_catalog(root):
    catalog = horizontal_catalog(root)
    dest = Path(__file__).with_name("geometry_steps") / "horizontal.js"
    dest.write_text(
        "const horizontal = "
        + json.dumps(
            catalog, ensure_ascii=False, allow_nan=False, separators=(",", ":")
        )
        + ";\n"
    )


if __name__ == "__main__":
    publish_catalog(Path("build/stem10/horizontal-edges"))
