"""Reference-side operations for verified incremental releases."""

import json
import shutil
from collections import defaultdict
from itertools import combinations
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from shapely.errors import GEOSException

from engine.admission import digest, read
from engine.outline_bank import append_sample
from engine.outlines import parse, shape
from engine.reference_pool import (
    agrees,
    expand,
    inspect_candidate,
    load_candidate,
    sample,
)
from engine.rejected_layout import fingerprint
from reference_rounds import build_base, policy, read_bank, root, save


def base_bank(chars, current, out):
    """Cache only the non-recursive base, never a partially admitted batch."""
    key = fingerprint([current, chars])
    cache = root / "build" / "admission-banks" / key
    cache.parent.mkdir(parents=True, exist_ok=True)
    if not cache.exists():
        with TemporaryDirectory(dir=cache.parent) as tmp:
            stage = Path(tmp) / "base"
            stage.mkdir()
            build_base(stage, chars)
            if policy() != current:
                raise ValueError("基础库构建期间规则变化")
            stage.rename(cache)
    hashes = read(cache / "banks.json")
    for name in ("outline-bank.npz", "stroke-bank.npz"):
        shutil.copyfile(cache / name, out / name)
        if digest((out / name).read_bytes()) != hashes[name]:
            raise ValueError("基础库版本不符 " + name)
    save(out / "banks.json", hashes)
    return read_bank(out / "outline-bank.npz")


def reserve(bank, delta, rules, rnd):
    """Offer extra proportions to the existing second pass, never as primary votes.

    A sample needs the same dimensions on the saved contour and agreement
    with two distinct primary witnesses. Reserve entries cannot qualify one
    another, nor can two slots of the same character count as two witnesses.
    """
    primary = defaultdict(list)
    spans = set(bank.get("span_peers", ()))
    seen = set()
    for j, (k, name, vec, _) in enumerate(bank["labels"]):
        key = name, tuple(vec)
        seen.add((k, key))
        if j not in spans:
            primary[key].append(j)
    added = []
    for k, (folder, origin) in sorted(delta.items()):
        cut, glyph, qa = load_candidate(folder, k)
        state, slots = inspect_candidate(k, cut, glyph, qa, rules.get(k))
        if state != "通过" or k not in bank["vectors"]:
            continue
        for name, vec, slot, reason in slots:
            key = name, vec
            if (
                reason
                or (k, key) in seen
                or list(vec) != bank["vectors"][k][slot - 1]
                or len(glyph["medians"][slot - 1]) < 2
            ):
                continue
            one = {
                "labels": [],
                "records": [],
                "edges": [],
                "profiles": [],
                "originals": {},
            }
            try:
                poly = shape(parse(glyph["strokes"][slot - 1]))
                if (
                    poly.geom_type != "Polygon"
                    or not poly.is_valid
                    or poly.is_empty
                    or poly.interiors
                ):
                    continue
                append_sample(one, k, slot, name, list(vec), glyph)
                candidate = sample(one, 0)
            except (ValueError, GEOSException, FloatingPointError):
                continue
            for a, b in combinations(primary[key], 2):
                witnesses = [
                    [bank["labels"][idx][0], bank["labels"][idx][3]] for idx in (a, b)
                ]
                if len({k, witnesses[0][0], witnesses[1][0]}) != 3:
                    continue
                if not agrees([candidate, sample(bank, a), sample(bank, b)], vec):
                    continue
                index = len(bank["labels"])
                bank.setdefault("span_peers", []).append(index)
                for field in ("labels", "records", "profiles", "edges"):
                    bank[field].extend(one[field])
                for field in ("ratios", "originals"):
                    if "0" in one[field]:
                        bank.setdefault(field, {})[str(index)] = one[field]["0"]
                seen.add((k, key))
                added.append(
                    {
                        "char": k,
                        "name": name,
                        "features": list(vec),
                        "slot": slot,
                        "source_round": origin,
                        "round": rnd,
                        "kind": "span",
                        "glyph_sha256": qa["verdict"]["glyph_sha256"],
                        "peers": witnesses,
                    }
                )
                break
    bank.setdefault("promotions", []).extend(added)
    return added


def rebuild(work, chars, current, latest, states, changed, rules, rnd):
    """Re-index unchanged evidence without letting a superseded vote survive."""
    bank = base_bank(chars, current, work)
    retained = {k: item for k, item in latest.items() if k not in changed}
    result = expand(bank, retained, rules, rnd)
    if any(v != states[k] for k, v in result["states"].items()):
        raise ValueError("原快照状态变化，需单独复核")
    return bank


def freeze(bank, folder):
    folder.mkdir(exist_ok=True, parents=True)
    file = folder / "outline-bank.npz"
    np.savez_compressed(
        file, meta=json.dumps(bank, ensure_ascii=False, allow_nan=False)
    )
    return digest(file.read_bytes())
