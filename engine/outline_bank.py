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
from engine.contour_model import contour_form, register
from engine import exposed_edges, corner_profile
from engine.admission import read, production_seeds, templates, vetoes, digest, validate_promoted, audit_pass


def append_sample(bank, k, slot, name, vec, glyph, line=None):
    """Measure fixed and recursive examples with identical end masks."""
    path = glyph["strokes"][slot - 1]
    if line is None:
        line = glyph["medians"][slot - 1]
    original = shape(parse(path))
    poly, cuts = visible(original, line, tuple(x == "有" for x in vec[3:]), contour_form(name, vec[0]))
    neighbors = [shape(parse(s)) for i, s in enumerate(glyph["strokes"])
                 if i != slot - 1] if cuts else []
    edge = exposed_edges.measure(original, poly, cuts, vec, neighbors)[0]
    profile = (corner_profile.profile(original, True) if vec[0] == "垂竖折弯钩"
               else corner_profile.profile(poly))
    points, *metadata = register(poly, vec[0], vec, name, cuts)
    if vec[3:] == ["无", "无"]:
        bank["originals"][str(len(bank["labels"]))] = [path, line]
    x, y, X, Y = original.bounds
    bank.setdefault("ratios", {})[str(len(bank["labels"]))] = (X-x)/(Y-y)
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
                poly = shape(parse(glyph["strokes"][slot-1]))
                if poly.geom_type != "Polygon" or not poly.is_valid or poly.is_empty or poly.interiors:
                    continue
                append_sample(one, k, slot, name, vec, glyph)
            except ValueError:
                continue
            candidates[key][k] = dict(char=k, slot=slot, glyph=glyph, sample=sample(one, 0))
    for key, items in candidates.items():
        anchors = [sample(samples, j) for j in members[key].values()]
        for item in select(anchors, list(items.values()), list(key)):
            append_sample(samples, item["char"], item["slot"], name, list(key), item["glyph"])


def supplement(bank, approved, vectors, data, rules):
    """Supplement reviewed peers with verified rectangles and native rounded feet."""
    from engine.native_evidence import native_fold_foot
    from engine.reference_pool import CAPACITY, sample, select
    from shapely.errors import GEOSException

    catalog = read(data / "catalog.json")["characters"]
    groups = defaultdict(dict)
    for j, (k, name, vec, _) in enumerate(bank["labels"]):
        groups[name, tuple(vec)][k] = j
    options = defaultdict(dict)
    for k, (path, expected, kind) in sorted(approved.items()):
        if k in rules:
            continue
        review = data / "reviews" / f"{ord(k):x}.json"
        reviewed = kind == "human" and review.exists() and read(review).get("decision") == "reviewed_pass"
        if not reviewed and not any(v and v[0] in ("类似横", "类似横折", "廴型横折折撇", "及型横折折撇") for v in vectors[k]):
            continue
        raw = path.read_bytes()
        if digest(raw) != expected:
            raise ValueError("changed reference " + k)
        glyph = json.loads(raw)
        for slot, vec in enumerate(vectors[k], 1):
            if not vec:
                continue
            name = catalog[k]["sequence"][slot-1][0]
            rounded = name == "横折钩" and vec[0] == "类似横折" and vec[2] == "有" and vec[4] == "无"
            if not reviewed and not rounded and name != "横折折撇" and (name != "平点" or vec[0] != "类似横"):
                continue
            key = name, tuple(vec)
            if k in groups[key] or k in options[key]:
                continue
            one = dict(labels=[], records=[], edges=[], originals={}, profiles=[])
            try:
                poly = shape(parse(glyph["strokes"][slot-1]))
                if poly.geom_type != "Polygon" or not poly.is_valid or poly.is_empty or poly.interiors:
                    continue
                if rounded:
                    source = data / "font-inputs" / f"{ord(k):x}.json"
                    if not source.exists() or not native_fold_foot(poly, shape(parse(read(source)["path"]))):
                        continue
                append_sample(one, k, slot, name, vec, glyph)
            except (ValueError, GEOSException):
                continue
            options[key][k] = dict(char=k, slot=slot, glyph=glyph, sample=sample(one, 0))
    for (name, vec), pool in options.items():
        anchors = [sample(bank, j) for j in groups[name, vec].values()]
        for item in select(anchors, list(pool.values()), list(vec), limit=CAPACITY):
            append_sample(bank, item["char"], item["slot"], name, list(vec), item["glyph"])


def add_span_peers(bank, approved, vectors, data, rules):
    """Qualify alternative proportions without moving the existing atlas centre.

    Require three independent, mutually consistent examples of one exact
    class. Never use an old rejection or a transfer-only donor as a witness.
    """
    from engine.reference_pool import agrees, sample
    from shapely.errors import GEOSException

    catalog = read(data / "catalog.json")["characters"]
    used = {(k, name, tuple(v)) for k, name, v, _ in bank["labels"]}
    groups = defaultdict(dict)
    for k, (path, expected, _) in sorted(approved.items()):
        if k in rules:
            continue
        glyph = None
        for slot, v in enumerate(vectors[k], 1):
            if not v or v[0] not in ("常规撇折", "常规竖弯钩", "横折垂弯钩", "横折倾弯钩"):
                continue
            name = catalog[k]["sequence"][slot-1][0]
            key = name, tuple(v)
            if (k, *key) in used or k in groups[key]:
                continue
            if glyph is None:
                raw = path.read_bytes()
                if digest(raw) != expected:
                    raise ValueError("changed span peer " + k)
                glyph = json.loads(raw)
            one = dict(labels=[], records=[], edges=[], originals={}, profiles=[])
            try:
                poly = shape(parse(glyph["strokes"][slot-1]))
                if (poly.geom_type != "Polygon" or not poly.is_valid or poly.is_empty
                        or poly.interiors or len(glyph["medians"][slot-1]) < 2):
                    continue
                append_sample(one, k, slot, name, v, glyph)
            except (ValueError, GEOSException):
                continue
            groups[key][k] = (one["ratios"]["0"], k, slot, sample(one, 0), glyph)

    for (name, vec), candidates in groups.items():
        items = sorted(candidates.values(), key=lambda x: x[:3])
        qualified = set()
        for i in range(len(items)-2):
            if agrees([x[3] for x in items[i:i+3]], vec):
                qualified.update(range(i, i+3))
        # A rare shape can have only one or two new examples. Existing
        # exact pins may complete the independent three-way comparison.
        if len(items) < 20:
            from itertools import combinations
            anchors = [(k, sample(bank, i)) for i, (k, n, v, _) in enumerate(bank["labels"])
                       if n == name and tuple(v) == vec]
            peers = anchors + [(item[1], item[3]) for item in items]
            for j, item in enumerate(items):
                if j in qualified:
                    continue
                others = [r for c, r in peers if c != item[1]]
                if any(agrees([item[3], a, b], vec) for a, b in combinations(others, 2)):
                    qualified.add(j)
        for j in sorted(qualified):
            _, k, slot, _, glyph = items[j]
            bank.setdefault("span_peers", []).append(len(bank["labels"]))
            append_sample(bank, k, slot, name, list(vec), glyph)


def human_hook_reserve(approved, vectors, data, rules, veto):
    """Keep extra complete strokes separate from atlas votes and transfer donors."""
    from engine.template_priority import explicit_confirmation

    catalog = read(data / "catalog.json")["characters"]
    extras = []
    for k, (path, expected, kind) in sorted(approved.items()):
        if kind != "human" or k in rules or expected in veto.get(k, {}):
            continue
        slots = [i for i, row in enumerate(catalog[k]["sequence"]) if row[0] == "竖折折钩"]
        if not slots:
            continue
        if path.parent.name == "reviewed":
            review = read(data / "reviews" / f"{ord(k):x}.json")
            if review.get("decision") != "reviewed_pass" and not explicit_confirmation(review):
                continue
        raw = path.read_bytes()
        if digest(raw) != expected:
            raise ValueError("changed hook reference " + k)
        glyph = json.loads(raw)
        for i in slots:
            vec = vectors[k][i]
            if vec and vec[3:] == ["无", "无"] and len(glyph["medians"][i]) >= 2:
                extras.append([k, i + 1, vec, glyph["strokes"][i], expected])
    return extras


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
    moved = []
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
            if name in ("撇折", "撇", "横撇", "平点", "撇点", "横折折撇", "竖提"):
                current = index["vectors"].get(k)
                if not current or not current[slot-1]:
                    continue
                new = current[slot-1]
                if new != vec:
                    if (name in ("撇", "横撇", "撇折") and new[:4] == vec[:4]
                            or name == "撇" and vec[1] == "有" and new[1] in ("直", "弧")
                            and new[0] == vec[0] and new[2:4] == vec[2:4]
                            or name in ("平点", "撇点", "横折折撇") and new[1:] == vec[1:]):
                        moved.append((k, slot, name, new, g, line))
                    continue
            if name == "横" and vec[0] == "类似提" and k in files:
                fresh = index["vectors"][k][slot-1]
                if vec[1] == "无" and fresh == [vec[0], "有", *vec[2:]]:
                    # revisedAxes now recognizes this native head serif.
                    # Never retain the previous five-axis vote in the bank.
                    moved.append((k, slot, name, fresh, g, line))
                    continue
            if (name == "竖" and k in files
                    and index["vectors"][k][slot-1] != vec):
                continue
            if name == "横折钩" and k in files:
                fresh = index["vectors"][k][slot-1]
                if fresh != vec:
                    if fresh and fresh[0] == "类似横折" and fresh[1:] == vec[1:]:
                        moved.append((k, slot, name, fresh, g, line))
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
    seen = {(k, n, tuple(v)) for k, n, v, _ in samples["labels"]}
    for k, slot, name, vec, glyph, line in moved:
        key = k, name, tuple(vec)
        if key not in seen:
            append_sample(samples, k, slot, name, vec, glyph, line)
            seen.add(key)
    supplement(samples, approved, index["vectors"], data, rules)
    add_span_peers(samples, approved, index["vectors"], data, rules)
    meta = dict(
        version=15,
        human_hooks=human_hook_reserve(approved, index["vectors"], data, rules, veto),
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
