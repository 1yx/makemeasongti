"""Human decisions refer to the entire ordered partition, never to a stroke in isolation."""

import json
from functools import lru_cache
from hashlib import sha256
from pathlib import Path

import shapely as sh


def signature(parts):
    # Canonical ring direction, start point and subpixel output precision.
    return sha256(
        b"".join(
            sh.normalize(sh.set_precision(g, 0.01)).simplify(0.02).wkb for g in parts
        )
    ).hexdigest()


@lru_cache(maxsize=1)
def ledger():
    from engine.admission import donor_holds

    path = Path("data/rejected/layouts.json")
    if not path.exists():
        return {}
    held = donor_holds()
    records = json.loads(path.with_name("index.json").read_text())
    pending = Path("data/dimension-reviews/dim3.json")
    versions = json.loads(pending.read_text())["rejected"] if pending.exists() else {}
    versions.update({k: r["glyph_sha256"] for k, r in records.items()})
    return {
        k: v
        for k, v in json.loads(path.read_text()).items()
        if k in held and versions.get(k) == v["version"]
    }


def rejected(k, parts):
    entry = ledger().get(k)
    return bool(entry and entry["layout"] == signature(parts))
