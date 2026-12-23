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
from engine.rejected_layout import policies, reference_allowed
from engine.contour_model import register
from engine import exposed_edges, corner_profile
from engine.admission import read, production_seeds, templates, vetoes, digest, validate_promoted, audit_pass


def append_sample(bank, k, slot, name, vec, glyph, line=None):
    """Measure fixed and recursive examples with identical end masks."""
    path = glyph["strokes"][slot - 1]
    if line is None:
        line = glyph["medians"][slot - 1]
    original = shape(parse(path))
    poly, cuts = visible(original, line, tuple(x == "有" for x in vec[3:]), vec[0])
    neighbors = [shape(parse(s)) for i, s in enumerate(glyph["strokes"])
                 if i != slot - 1] if cuts else []
    edge = exposed_edges.measure(original, poly, cuts, vec, neighbors)[0]
    profile = (corner_profile.profile(original, True) if vec[0] == "垂竖折弯钩"
               else corner_profile.profile(poly))
    points, *metadata = register(poly, vec[0], vec, name, cuts)
    if vec[3:] == ["无", "无"]:
        bank["originals"][str(len(bank["labels"]))] = [path, line]
    bank["edges"].append(edge)
    bank["profiles"].append(profile)
    bank["labels"].append([k, name, vec, slot])
    bank["records"].append([points.tolist(), *metadata])


def seed_flat_heads(samples, approved, vectors, data):
    """Bootstrap a missing flat-top group from verified human contours only."""
    from engine.reference_pool import sample, select
    vec = ["垂竖", "无", "有", "无", "无"]
    if any(label[2] == vec for label in samples["labels"]):
        return
    from shapely.geometry import LineString
    candidates = []
    for k, (path, expected, kind) in sorted(approved.items()):
        if kind != "human" or vec not in vectors[k]:
            continue
        review = data / "reviews" / f"{ord(k):x}.json"
        if not review.exists() or read(review).get("decision") != "reviewed_pass":
            continue
        raw = path.read_bytes()
        if digest(raw) != expected:
            raise ValueError("changed flat head reference " + k)
        glyph = json.loads(raw)
        for i, v in enumerate(vectors[k]):
            if v != vec:
                continue
            poly = shape(parse(glyph["strokes"][i]))
            x, y, X, Y = poly.bounds
            if not (poly.is_valid and poly.geom_type == "Polygon" and not poly.interiors
                    and poly.boundary.buffer(.01).covers(LineString([(x,Y),(X,Y)]))):
                continue
            one = dict(labels=[], records=[], edges=[], originals={}, profiles=[])
            try:
                append_sample(one, k, i+1, "竖", vec, glyph)
            except ValueError:
                continue
            candidates.append(dict(char=k, slot=i+1, glyph=glyph, sample=sample(one, 0)))
            break
    for item in select([], candidates, vec):
        append_sample(samples, item["char"], item["slot"], "竖", vec, item["glyph"])


def add_hook_references(samples, pins, approved, vectors):
    """Keep incumbents before moved pins. Refill sparse classes with reviewed peers."""
    from engine.reference_pool import LIMIT, sample, select

    name = "竖折折钩"
    members = defaultdict(dict)
    for _, k, slot, vec, g, line in sorted(pins, key=lambda item: item[0]):
        group = members[tuple(vec)]
        if k in group or len(group) >= LIMIT:
            continue
        group[k] = len(samples["labels"])
        append_sample(samples, k, slot, name, vec, g, line)

    candidates = defaultdict(dict)
    for k, (path, expected, kind) in sorted(approved.items()):
        for slot, vec in enumerate(vectors[k], 1):
            if not vec or vec[0] not in ("垂竖折弯钩", "倾竖折弯钩"):
                continue
            key = tuple(vec)
            if len(members[key]) >= LIMIT or k in members[key] or k in candidates[key]:
                continue
            review = Path("data/reviews") / f"{ord(k):x}.json"
            if kind != "human" or not review.exists() or read(review).get("decision") != "reviewed_pass":
                continue
            raw = path.read_bytes()
            if digest(raw) != expected:
                raise ValueError("changed hook reference " + k)
            glyph = json.loads(raw)
            one = dict(labels=[], records=[], edges=[], originals={}, profiles=[])
            try:
                append_sample(one, k, slot, name, vec, glyph)
            except ValueError:
                continue
            candidates[key][k] = dict(char=k, slot=slot, glyph=glyph, sample=sample(one, 0))
    for key, items in candidates.items():
        anchors = [sample(samples, j) for j in members[key].values()]
        for item in select(anchors, list(items.values()), list(key)):
            append_sample(samples, item["char"], item["slot"], name, list(key), item["glyph"])


def build(dest, excluded, targets, pool):
    data = Path("data")
    policy = pool.parent / "quad-veto.json" if pool else None
    veto = read(policy) if policy and policy.exists() else vetoes(data)
    approved = templates(data, excluded) if excluded else production_seeds(data, veto)
    files = {k: str(v[0]) for k, v in approved.items()}
    if pool:
        promoted = read(pool)
        if promoted and (excluded or not policy.exists() or any(
            not audit_pass(r) or r["sha256"] in veto.get(k, {}) for k, r in promoted.items()
        )):
            raise ValueError("unapproved recursive template")
        validate_promoted(data, pool, promoted)
        for k, r in promoted.items():
            p = pool.parent / "glyphs" / f"{k}.json"
            if digest(p.read_bytes()) != r["sha256"] or k in files:
                raise ValueError("invalid donor " + k)
            files[k] = str(p)
    payload = json.dumps(
        dict(files=files, targets=targets), ensure_ascii=False
    )
    index = json.loads(
        subprocess.check_output(
            ["node", "engine/outline_labels.mjs"], input=payload.encode()
        )
    )
    samples = dict(labels=[], records=[], edges=[], originals={}, profiles=[])
    judges = defaultdict(list)
    rules = policies(data)
    atlas = json.loads((data / "candidates/stroke_atlas/atlas.js").read_text().split("=", 1)[1][:-1])
    pins = references(atlas)
    verified = read(Path(__file__).resolve().parents[1] / "bench/atlas_reference_hashes.json")
    rows = json.loads(
        (data / "candidates/stroke_atlas/summaries.js")
        .read_text()
        .removeprefix("const SUMMARIES=")
        .removesuffix(";")
    )
    hook_pins = []
    for row in rows.values():
        name, vec = row["name"], row["features"]
        allowed = pins.get((name, tuple(vec)), [])
        for (k, slot), expected_hash in zip(
            row["references"], row["fingerprints"], strict=True
        ):
            if [k, slot] not in allowed or slot in judges.get(k, []):
                raise ValueError("invalid atlas reference " + k)
            if k in approved:
                file, expected, _ = approved[k]
                raw = file.read_bytes()
                if digest(raw) != expected:
                    raise ValueError("changed judge " + k)
                g = json.loads(raw)
                if slot > len(g["strokes"]):
                    continue
                path, line = g["strokes"][slot - 1], g["medians"][slot - 1]
            else:
                # A pinned, independently verified stroke is not a transfer donor.
                if (k in excluded or k not in rules or k in files
                        or verified.get(k + str(slot)) != expected_hash):
                    continue
                source = atlas["glyphs"][k]
                g = dict(strokes=[atlas["paths"][i] for i in source["paths"]])
                path = g["strokes"][slot - 1]
                line = source["referenceLines"][str(slot - 1)]
                if not reference_allowed(rules[k], slot, path):
                    continue
            if fingerprint(path, line) != expected_hash:
                continue
            if (name in ("竖", "撇") and k in files
                    and index["vectors"][k][slot-1] != vec):
                continue
            if name == "竖折折钩":
                # A verified outline may have moved to another leading direction.
                # Never transfer votes across a change in the four end labels.
                current = index["vectors"].get(k, [])
                new = current[slot - 1] if current else None
                if new and new[1:] == vec[1:]:
                    hook_pins.append((new != vec, k, slot, new, g, line))
                continue
            append_sample(samples, k, slot, name, vec, g, line)
            judges[k].append(slot)
    add_hook_references(samples, hook_pins, approved, index["vectors"])
    for k, name, vec, slot in samples["labels"]:
        if k in files and index["vectors"][k][slot - 1] != vec:
            raise ValueError("stale atlas classification " + k)
    seed_flat_heads(samples, approved, index["vectors"], data)
    meta = dict(
        version=14,
        **samples,
        classes=index["labels"],
        roles=index["roles"],
        vectors=index["vectors"],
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
