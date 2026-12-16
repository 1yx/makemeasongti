"""Freeze atlas votes from admitted versions, excluding recursive additions."""

import json
import subprocess
import sys
from collections import defaultdict
from pathlib import Path
import numpy as np

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bench.stroke_summary import visible, references, fingerprint
from engine.outlines import parse, shape
from engine.contour_model import register
from engine.admission import read, production_seeds, templates, vetoes, digest


def build(dest, excluded, targets, pool):
    data = Path("data")
    policy = pool.parent / "quad-veto.json" if pool else None
    veto = read(policy) if policy and policy.exists() else vetoes(data)
    approved = templates(data, excluded) if excluded else production_seeds(data, veto)
    files = {k: str(v[0]) for k, v in approved.items()}
    if pool:
        for k, r in read(pool).items():
            p = pool.parent / "glyphs" / f"{k}.json"
            if digest(p.read_bytes()) != r["sha256"] or k in files:
                raise ValueError("invalid donor " + k)
            files[k] = str(p)
    labels, records = [], []
    judges = defaultdict(list)
    pins = references()
    rows = json.loads(
        (data / "candidates/stroke_atlas/summaries.js")
        .read_text()
        .removeprefix("const SUMMARIES=")
        .removesuffix(";")
    )
    for row in rows.values():
        name, vec = row["name"], row["features"]
        allowed = pins.get((name, tuple(vec)), [])
        for (k, slot), expected_hash in zip(
            row["references"], row["fingerprints"], strict=True
        ):
            if [k, slot] not in allowed or slot in judges.get(k, []):
                raise ValueError("invalid atlas reference " + k)
            if k not in approved:
                continue
            file, expected, _ = approved[k]
            raw = file.read_bytes()
            if digest(raw) != expected:
                raise ValueError("changed judge " + k)
            g = json.loads(raw)
            if slot > len(g["strokes"]):
                continue
            path, line = g["strokes"][slot - 1], g["medians"][slot - 1]
            if fingerprint(path, line) != expected_hash:
                continue
            poly, _ = visible(
                shape(parse(path)), line, tuple(x == "有" for x in vec[3:]), vec[0]
            )
            points, width = register(poly, vec[0], vec)
            labels.append([k, name, vec, slot])
            records.append([points.tolist(), width])
            judges[k].append(slot)
    payload = json.dumps(
        dict(files=files, targets=targets, judges=judges), ensure_ascii=False
    )
    index = json.loads(
        subprocess.check_output(
            ["node", "engine/outline_labels.mjs"], input=payload.encode()
        )
    )
    for k, name, vec, slot in labels:
        if index["vectors"][k][slot - 1] != vec:
            raise ValueError("stale atlas classification " + k)
    meta = dict(
        version=5,
        records=records,
        classes=index["labels"],
        roles=index["roles"],
        vectors=index["vectors"],
        verticals=index["verticals"],
        labels=labels,
        excluded=excluded,
    )
    np.savez_compressed(
        dest,
        meta=json.dumps(meta, ensure_ascii=False),
    )


if __name__ == "__main__":
    build(
        Path(sys.argv[1]),
        sys.argv[2],
        sys.argv[3],
        Path(sys.argv[4]) if sys.argv[4] else None,
    )
