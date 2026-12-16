"""Freeze atlas votes from admitted versions, excluding recursive additions."""

import json
import subprocess
import sys
from pathlib import Path
import numpy as np

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from bench.stroke_summary import sample, raster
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
    payload = json.dumps(
        dict(files=files, targets=targets, judges=list(approved)), ensure_ascii=False
    )
    index = json.loads(
        subprocess.check_output(
            ["node", "engine/outline_labels.mjs"], input=payload.encode()
        )
    )
    labels = []
    images = []
    aspects = []
    cat = read(data / "catalog.json")["characters"]
    for k, (file, expected, _) in approved.items():
        raw = file.read_bytes()
        if digest(raw) != expected:
            raise ValueError("changed judge " + k)
        g = json.loads(raw)
        for j, (vec, path, line) in enumerate(
            zip(index["vectors"][k], g["strokes"], g["medians"], strict=True)
        ):
            try:
                rings, _ = sample(path, line, tuple(x == "有" for x in vec[3:]))
                img, wh = raster(rings)
            except ValueError:
                continue
            labels.append([k, cat[k]["sequence"][j][0], vec])
            images.append(np.packbits(img))
            aspects.append(np.log(wh[0] / wh[1]))
    meta = dict(
        version=2,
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
        images=np.array(images),
        aspects=np.array(aspects),
    )


if __name__ == "__main__":
    build(
        Path(sys.argv[1]),
        sys.argv[2],
        sys.argv[3],
        Path(sys.argv[4]) if sys.argv[4] else None,
    )
