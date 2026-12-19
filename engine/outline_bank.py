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
from engine import exposed_edges, corner_profile
from engine.admission import read, production_seeds, templates, vetoes, digest, donor_holds


def build(dest, excluded, targets, pool):
    data = Path("data")
    policy = pool.parent / "quad-veto.json" if pool else None
    veto = read(policy) if policy and policy.exists() else vetoes(data)
    approved = templates(data, excluded) if excluded else production_seeds(data, veto)
    files = {k: str(v[0]) for k, v in approved.items()}
    if pool:
        promoted = read(pool)
        if promoted.keys() & donor_holds(data):
            raise ValueError("recursive template awaiting human repair")
        for k, r in promoted.items():
            p = pool.parent / "glyphs" / f"{k}.json"
            if digest(p.read_bytes()) != r["sha256"] or k in files:
                raise ValueError("invalid donor " + k)
            files[k] = str(p)
    labels, records, edges = [], [], []
    originals = {}
    profiles = []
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
            if vec[3:] == ["无", "无"]:
                originals[len(labels)] = [path, line]
            original = shape(parse(path))
            poly, cuts = visible(original, line, tuple(x == "有" for x in vec[3:]), vec[0])
            neighbors = [shape(parse(s)) for i, s in enumerate(g["strokes"])
                         if i != slot - 1] if cuts else []
            edges.append(exposed_edges.measure(original, poly, cuts, vec, neighbors)[0])
            profiles.append(corner_profile.profile(original, True) if vec[0]=="垂竖折弯钩" else corner_profile.profile(poly))
            points, *metadata = register(poly, vec[0], vec, name, cuts)
            labels.append([k, name, vec, slot])
            records.append([points.tolist(), *metadata])
            judges[k].append(slot)
    payload = json.dumps(
        dict(files=files, targets=targets), ensure_ascii=False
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
        version=14,
        edges=edges,
        records=records, originals=originals, profiles=profiles,
        classes=index["labels"],
        roles=index["roles"],
        vectors=index["vectors"],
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
