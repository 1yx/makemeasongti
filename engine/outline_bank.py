"""Build a per-batch bank from actual admitted outlines. No medians or target guides."""

import json
import sys
import subprocess
from pathlib import Path
import numpy as np
import cv2 as cv

SIZE = 48


def mask(rings):
    pts = np.vstack(rings)
    lo = pts.min(0)
    dims = np.maximum(pts.max(0) - lo, 1.0)
    canvas = np.zeros((SIZE, SIZE), np.uint8)
    cv.fillPoly(
        canvas,
        [
            np.rint((np.asarray(r) - lo) * ((SIZE - 1) * 16 / dims)).astype("int32")
            for r in rings
        ],
        1,
        shift=4,
    )
    return canvas, float(np.log(dims[0] / dims[1]))


def build(dest, excluded, targets, pool):
    from admission import read, production_seeds, templates, vetoes, digest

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
    payload = json.dumps(dict(files=files, targets=targets), ensure_ascii=False)
    index = json.loads(
        subprocess.check_output(
            ["node", "engine/outline_labels.mjs"], input=payload.encode()
        )
    )
    classes = {}
    labels = []
    images = []
    aspects = []
    cat = read(data / "catalog.json")["characters"]
    for k, items in index["labels"].items():
        classes[k] = [name for name, _ in items]
        if k not in approved:
            continue  # identify recursive donors, never use them as judges
        for j, (label, rings) in enumerate(items):
            if len(rings) != 1:
                continue
            img, aspect = mask(rings)
            labels.append([k, j, cat[k]["sequence"][j][0], label])
            images.append(np.packbits(img))
            aspects.append(aspect)
    meta = dict(classes=classes, roles=index["roles"], labels=labels, excluded=excluded)
    np.savez(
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
