"""Index accepted donors and fit their contours to the target layout."""

import functools
from contextvars import ContextVar
from engine.template_priority import choose_component, source as template_source
from engine.spatial_retry import envelopes, relations, consistent
from engine.order_index import OperandPositions, SequenceIndex, spatial_slot
import hashlib
import json
import math
import os
import subprocess
from collections import Counter, defaultdict
from pathlib import Path

import cv2 as cv
import numpy as np
from bars import detached_crossings, interleaved_regions, inserted_rows
from topology import adjacency, match_shoulder, shoulders
from admission import templates, audit_pass, production_seeds, vetoes, validate_promoted
from components import direct_slot, partitions, operand_edges
from frame import detached_frame
from outlines import parse, shape
from ownership import inspect as ownership_checks
from shapely.geometry import LineString, Point

cv.setNumThreads(1)
here = Path(__file__).parent
root = here.parent
data = root / "data"
out = Path(os.environ["OUTPUT"])
read = lambda p: json.loads(p.read_text())
chars = os.environ["TARGETS"]
pool_file = os.environ.get("PROMOTED_POOL")
promoted = read(Path(pool_file)) if pool_file else {}
policy = Path(pool_file).parent / "quad-veto.json" if pool_file else None
production = bool(policy and policy.exists() and not chars)
veto = read(policy) if production else {}
if promoted and (not production or any(
    not audit_pass(r) or r["sha256"] in veto.get(k, {}) for k, r in promoted.items()
)):
    raise ValueError("unapproved recursive template")
if promoted:
    validate_promoted(data, Path(pool_file), promoted)
if set(promoted).intersection(os.environ.get("ACTIVE_TARGETS", chars)):
    raise ValueError("current batch cannot donate to itself")
structures = json.loads(
    subprocess.check_output(
        ["node", "engine/structure.mjs", os.environ.get("ACTIVE_TARGETS", chars)]
    )
)
catalog = read(data / "catalog.json")
cat = catalog["characters"]
positions = OperandPositions(catalog)
seq = lambda k: [tuple(s) for s in cat[k]["sequence"]]
# Matching key: ordered stroke names + atomic component + local stroke index.
# Within each exact component pattern, prefer the prevalent stroke-trend class.
approved = (
    production_seeds(data, veto if production else vetoes(data))
    if not chars
    else templates(data, chars)
)
if approved.keys() & promoted.keys():
    raise ValueError("duplicate donor version")
from outline_gate import OutlineGate

outline = (
    OutlineGate(os.environ["OUTLINE_BANK"], chars, [*approved, *promoted])
    if os.environ.get("OUTLINE_BANK")
    else None
)
trends = {
    (c, n - 1): kind
    for name, entry in read(data / "stroke-trends/index.json")["names"].items()
    for kind, items in entry["sigs"].items()
    for c, n, *_ in items
    if c in approved and approved[c][0].parent == data / "reviewed"
}


def signature(k, i, n):
    return tuple(trends.get((k, t), "未索引") for t in range(i, i + n))


sources = defaultdict(list)
byname = defaultdict(list)
patterns = defaultdict(list)
for k in [*sorted(approved), *promoted]:
    s = seq(k)
    allowed = {i for i, vec in enumerate(outline.vectors[k], 1) if vec} if outline else None
    for i in range(len(s)):
        if allowed is not None and i + 1 not in allowed:
            continue
        byname[s[i][0]].append((k, i))
        for j in range(i + 1, len(s) + 1):
            if allowed is not None and j not in allowed:
                break
            sources[tuple(s[i:j])].append((k, i))
            if outline:
                patterns[tuple(a[0] for a in s[i:j])].append((k, i))


def raster(loops, size=384):
    a = np.zeros((size, size), np.uint8)
    cv.fillPoly(
        a,
        [np.rint(p * (size / 1024) * 16).astype(np.int32) for p in loops],
        255,
        shift=4,
    )
    return a


def box(pts):
    return np.array([pts.min(0), pts.max(0)])


def fit(p, a, b):
    return (p - a[0]) / (a[1] - a[0]) * (b[1] - b[0]) + b[0]


# Work in (x,y+110), y up.
@functools.lru_cache(500)
def glyph(k):
    if k in promoted:
        record = promoted[k]
        payload = (Path(pool_file).parent / "glyphs" / f"{k}.json").read_bytes()
        if hashlib.sha256(payload).hexdigest() != record["sha256"]:
            raise ValueError("generated donor changed: " + k)
        return json.loads(payload)
    if k in chars:
        raise ValueError("target is not a template: " + k)
    file, expected, _ = approved[k]
    content = file.read_bytes()
    if hashlib.sha256(content).hexdigest() != expected:
        raise ValueError("approved glyph changed: " + k)
    return json.loads(content)


@functools.lru_cache(1900)
def donor(k, i, n):
    g = glyph(k)
    ls = [parse(p) for p in g["strokes"][i : i + n]]
    if len(ls) != n or not all(ls):
        return
    pts = [[p for p, *_ in s] for s in ls]
    bounds = box(np.vstack(sum(pts, [])))
    norm = [[fit(p, bounds, np.array([[1, 1], [126, 126]])) for p in r] for r in pts]
    im = np.zeros((128, 128), np.uint8)
    for r in norm:
        cv.fillPoly(im, [np.rint(p * 16).astype(np.int32) for p in r], 255, shift=4)
    return ls, bounds, cv.GaussianBlur(im, (9, 9), 2)


strict_operands = ContextVar("strict_operands", default=())
spatial_sample = ContextVar("spatial_sample", default=None)
lookup = ContextVar("lookup", default="component")


@functools.lru_cache(maxsize=1)
def skeleton_index():
    return SequenceIndex(catalog, sources)


def indexed(key):
    mode = lookup.get()
    if mode == "component":
        return sources.get(key, ())
    if mode in ("order", "regions"):
        return patterns.get(tuple(s[0] for s in key), ())
    return skeleton_index().get(key)


@functools.lru_cache(8192)
def median_boxes(c):
    return envelopes(glyph(c)["medians"])


@functools.lru_cache(2048)
def target_relations(k, ids):
    boxes = envelopes(structures[k][j]["points"] for j in ids)
    return None if boxes is None else relations(boxes)


@functools.lru_cache(65536)
def spatial_match(k, ids, c, i):
    expected = target_relations(k, ids)
    boxes = median_boxes(c)
    if expected is None or boxes is None or i < 0 or i + len(ids) > len(boxes):
        return False
    return consistent(expected, relations(boxes[i:i+len(ids)]))


def permitted(k, ids, c, i):
    if c == k or positions.conflicts(k, ids, c, i):
        return False
    return len(ids) == 1 or spatial_match(k, tuple(ids), c, i)


def eligible(pool, target, slots):
    for c, i in pool:
        if permitted(target, slots, c, i):
            yield c, i


def available(key, target, slots):
    return next(eligible(indexed(key), target, slots), None) is not None


@functools.lru_cache(maxsize=131072)
def sample_rank(candidate):
    # The key is independent of both the target and the size/order of the pool.
    c, i = candidate
    return hashlib.blake2b(f"{c}/{i}".encode(), digest_size=8).digest(), c, i


def choices(key, target, slots):
    # Filter before sampling, including the fallback for rare single strokes.
    pool = list(eligible(indexed(key), target, slots))
    if not pool and len(key) == 1:
        pool = list(eligible(byname[key[0][0]], target, slots))
    # A bounded, deterministic sample for common components.
    if len(pool) > 100:
        # A second spatial fit may probe the old index strata for missed shapes.
        if lookup.get() == "spatial":
            if spatial_sample.get() == "spread":
                return [pool[j * len(pool) // 80] for j in range(80)]
            if spatial_sample.get() == "track":
                spatial_sample.set("sampled")
        pool = sorted(pool, key=sample_rank)[:100]
    return pool


@functools.lru_cache(4096)
def donor_risks(c, i, n):
    if n < 2:
        return []
    polygons = [shape(s) for s in donor(c, i, n)[0]]
    return ownership_checks([entry[0] for entry in seq(c)[i : i + n]], polygons)[1]


def alternatives(k, m, slot, checks):
    ids = [j - 1 for j in m["slots"]]
    if any(op.ids == ids for op in strict_operands.get()):
        return
    offset = m["slots"].index(slot)
    key = tuple(seq(k)[j] for j in ids)
    original = m["char"], m["source"] - 1
    prior = m.get("outline_classes", [None] * len(ids))[offset]
    groups = defaultdict(list)
    exact = set(indexed(key))
    for c, i in patterns[tuple(s[0] for s in key)]:
        if (c, i) == original or not permitted(k, ids, c, i):
            continue
        label = " · ".join(outline.vectors[c][i + offset])
        groups[label].append((c, i))
    role = outline.roles[k][slot - 1]

    observed = checks[slot-1].get("features")
    hint = checks[slot-1].get("head_hint")
    flat = checks[slot-1].get("flat_ends", (False, False))

    def rank(label):
        vec = label.split(" · ")
        # Prefer a supported model that preserves the measured body.
        # Do not penalize a hidden decoration as if it were observable.
        distance = 0
        if observed:
            distance = 4 * (observed[0] != vec[0])
            for t in (1, 2):
                distance += observed[t+2] != vec[t+2]
                if observed[t+2] == "无" or flat[t-1]:
                    distance += observed[t] != vec[t]
        refs = outline.independent(k, key[offset][0], vec)
        if vec[0] == "变宽垂竖" and len(refs) < 2:
            refs = outline.independent(k, key[offset][0], ["垂竖", *vec[1:]])
        return (
            len(refs) < 2,
            label == prior,
            distance,
            bool(hint and vec[1] != hint["serif"]),
            not any(outline.classes[c][i + offset] == role for c, i in groups[label]),
            not exact.intersection(groups[label]),
            -len(groups[label]),
            label,
        )

    for label in sorted(groups, key=rank):
        pool = sorted(exact.intersection(groups[label])) or groups[label]
        yield label, pool[:: max(1, len(pool) // 40)][:50]


@functools.lru_cache(8192)
def provenance(c, i, n):
    if c in promoted:
        return "递归四象限"
    path, _, kind = approved[c]
    return template_source(data, c, path, kind, donor(c, i, n)[0])


def pick(key, b, mask, avoid, target, context=None, slots=None, candidates=None):
    if slots is None:
        raise ValueError("missing target slots")
    (x, y), (X, Y) = np.clip(np.rint((b + [0, 110]) * 0.375).astype(int), 0, 384)
    goal = cv.GaussianBlur(
        cv.resize(
            mask[y : max(y + 1, Y), x : max(x + 1, X)],
            (128, 128),
            interpolation=cv.INTER_AREA,
        ),
        (9, 9),
        2,
    )
    pool = (list(eligible(candidates, target, slots)) if candidates is not None
            else choices(key, target, slots))
    preferred = set()
    if context and lookup.get() in ("component", "spatial"):
        placement = direct_slot if lookup.get() == "component" else spatial_slot
        operator, slot, component = context
        preferred = {
            (c, i)
            for c, i in eligible(indexed(key), target, slots)
            if placement(
                catalog["models"],
                c,
                i,
                operator,
                slot,
                component,
                len(key),
                len(seq(c)),
            )
        }
        # Keep direct IDS matches even if common components were sampled.
        pool = sorted(set(pool) | preferred)
    if outline and slots is not None:
        roles = [outline.roles[target][j] for j in slots]
        compatible = [
            (c, i)
            for c, i in pool
            if all(not r or outline.classes[c][i + t] == r for t, r in enumerate(roles))
        ]
        pool = compatible or pool
    # An explicit pool alone can also be a stroke-order or region search.
    strict = next((op for op in strict_operands.get() if op.ids == slots), None)
    direct = preferred if lookup.get() == "component" else set()
    if strict:
        direct = set(strict.pool)
    classes = Counter(signature(k, i, len(key)) for k, i in pool)
    ranks = []
    for k, i in pool:
        d = donor(k, i, len(key))
        if not d:
            continue
        _, a, im = d
        ratio = (a[1] - a[0]) / (b[1] - b[0])
        err = cv.norm(im, goal, cv.NORM_L1) / (
            cv.sumElems(goal)[0] + cv.sumElems(im)[0]
        ) + 0.04 * abs(math.log(ratio[0] / ratio[1]))
        sig = signature(k, i, len(key))
        err += 0.01 * (1 - classes[sig] / len(pool))
        # P0 ranks sources separately. Other searches retain their score scale.
        machine = (production and k in promoted) or (
            k in approved and approved[k][2] == "quad"
        )
        if not strict and machine:
            err += 0.01
        ranks.append((err, k, i))
    if not ranks:
        raise ValueError("no template " + str(key))
    ordered = sorted(r for r in ranks if r[1:] not in avoid) or sorted(ranks)
    best = ordered[0]
    if direct:
        selected = choose_component(ordered, direct, len(key), donor_risks, provenance)
        if selected is not None:
            return selected, best
    elif preferred:
        # A direct operand wins near ties, never a poor silhouette.
        for score, c, i in ordered:
            if score > best[0] + 0.035:
                break
            if (c, i) in preferred and not donor_risks(c, i, len(key)):
                return (score, c, i), best
    # A strong silhouette match cannot distinguish alternative interior cuts.
    # Only switch when a comparably close donor clears the ownership checks.
    for candidate in ordered:
        score, c, i = candidate
        if score > best[0] + 0.12:
            break
        if not donor_risks(c, i, len(key)):
            return candidate, best
    return best, best


def tight(mask, b):
    (x, y), (X, Y) = np.clip(np.rint((b + [0, 110]) * 0.375).astype(int), 0, 384)
    u, v, w, h = cv.boundingRect(mask[y:Y, x:X])
    if min(w, h) < 4:
        return b
    return np.array([[x + u, y + v], [x + u + w - 1, y + v + h - 1]]) / 0.375 - [0, 110]


def search(im, mask, b):
    # Multi-scale local correlation. Position and size penalties keep repeated
    # components in distinct slots even when they have similar ink.
    goal = cv.resize(mask, (128, 128), interpolation=cv.INTER_AREA)
    goal = cv.GaussianBlur(goal, (3, 3), 0.65)
    base = (b + [0, 110]) / 8
    center = base.mean(0)
    size = base[1] - base[0]
    wh = size
    best = -1
    for scales in ([0.73, 0.88, 1.0, 1.13, 1.29], [0.935, 1.0, 1.065]):
        ref = wh
        for w in set(np.round(ref[0] * np.array(scales)).astype(int)):
            for h in set(np.round(ref[1] * np.array(scales)).astype(int)):
                if min(w, h) < 3 or max(w, h) > 128:
                    continue
                tmp = cv.resize(im, (w, h), interpolation=cv.INTER_AREA)
                corr = cv.matchTemplate(goal, tmp, cv.TM_CCORR_NORMED)
                for d, n in enumerate((w, h)):
                    offset = (np.arange(129 - n) + n / 2 - center[d]) / max(15, size[d])
                    corr -= 0.95 * (offset if d == 0 else offset[:, None]) ** 2
                _, score, _, pos = cv.minMaxLoc(corr)
                score -= 0.24 * np.sum(np.log([w, h] / size) ** 2)
                if score > best:
                    best = score
                    wh = np.array([w, h])
                    loc = np.array(pos)
    if best < 0:
        return b
    return np.array([loc + 0.25, loc + wh - 0.25]) * 8 - [0, 110]


def layout(k, ls, ink, target, mode):
    descend = mode == 7
    if descend:
        mode = 0
    avoid = set()
    if os.environ.get("RETRY_FROM"):
        previous = Path(os.environ["RETRY_FROM"]) / "detail" / (k + ".json")
        if previous.exists():
            info = read(previous)
            avoid = {
                (m["char"], m["source"] - 1)
                for m in info["matches"]
                if m["count"] > 1
                and (
                    not os.environ.get("LOCAL_RETRY")
                    or min(info["iou"][i - 1] for i in m["slots"]) < 0.50
                )
            }
    atoms = structures[k]
    sequence = seq(k)
    plans = []
    fixed = {}

    def key(ids):
        return tuple(sequence[i] for i in ids)

    def emit(ids, b, mask, flex):
        if len(ids) == 1 and not choices(key(ids), k, ids):
            # Do not substitute a different stroke type for a rare turn.
            plans.append((ids, b, 1.0, None, 0, None))
            return
        context = None
        glyph_model = catalog["models"][k]["glyph"]
        op = glyph_model.get("operator")
        if not chars and op in ("⿰", "⿱"):
            for slot, component in enumerate(glyph_model["operandList"]):
                if ids == [
                    j
                    for j, atom in enumerate(atoms)
                    if atom["path"][0] == f"{k}[{slot}]"
                ]:
                    context = op, slot, component
                    break
        native = detached_crossings(ink, b, [s[0] for s in key(ids)])
        candidates = None
        if native is not None and outline:
            native, parts = native
            vectors, _ = outline.classify(key(ids), parts)
            # A complete isolated group gives direct evidence for every slot.
            # Search by stroke sequence across components before ranking images.
            compatible = [(c, i) for c, i in patterns[tuple(s[0] for s in key(ids))]
                          if c != k and outline.vectors[c][i:i+len(ids)] == vectors
                          and permitted(k, ids, c, i)]
            if compatible:
                candidates = compatible
                context = None
                b = np.array(native.bounds).reshape(2, 2)
                mask = raster([np.asarray(native.exterior.coords) + [0, 110]])
                flex = False
        (err, c, i), first = pick(key(ids), b, mask, avoid, k, context, ids, candidates)
        if flex and mode != 2 and min(b[1] - b[0]) > 45:
            b = search(donor(first[1], first[2], len(ids))[2], mask, b)
            (err, c, i), first = pick(key(ids), b, mask, avoid, k, context, ids)
        plans.append((ids, b, err, c, i, first))

    def visit(ids, b, depth, mask, flex=False):
        # Keep the normal whole-block attempts. In spatial search, descend
        # nested IDS splits as well, even without horizontal anchor rows.
        branches = {atoms[i]["path"][depth] for i in ids if depth < len(atoms[i]["path"])}
        nested = (descend and len(branches) > 1
                  and all("[" in name for name in branches))
        if (
            not nested and available(key(ids), k, ids)
            and not (mode == 6 and depth == 0)
            and not (
                (mode == 3 or lookup.get() == "spatial") and depth == 0 and len({a["path"][0] for a in atoms}) > 1
            )
        ) or len(ids) == 1:
            emit(ids, b, mask, flex)
            return
        groups = defaultdict(list)
        for i in ids:
            path = atoms[i]["path"]
            groups[path[depth] if depth < len(path) else ""].append(i)
        if len(groups) > 1 and all("[" in name for name in groups):
            labels = sorted(groups)
            op = catalog["models"][labels[0].split("[")[0]]["glyph"]["operator"]
            parts = [groups[t] for t in labels]
            if atoms[parts[0][0]]["path"][depth + 1] == "冂":
                op = "⿵"
            if op in "⿰⿲⿱⿳":
                axis = int(op in "⿱⿳")
                if axis:
                    parts.reverse()
                start, end = b[:, axis]
                span = end - start
                weights = np.array([len(part) ** 0.52 for part in parts])
                projection = mask.sum(axis=axis) / 255
                grid = np.arange(len(projection)) / 0.375 - 110 * axis
                edges = operand_edges(start, end, weights, grid, projection, mode)
                for t, part in enumerate(parts):
                    sub = b.copy()
                    sub[:, axis] = edges[t : t + 2]
                    # Low-density valleys may still have crossing diagonals on either side.
                    # Expand into a neighbouring operand only if the cut touches ink.
                    cut = edges[t] if t else edges[t + 1]
                    if (
                        mode in (1, 2)
                        and projection[int((cut + 110 * axis) * 0.375)] > 3
                    ):
                        sub[0, axis] = max(
                            start, sub[0, axis] - span * (0.105 if mode == 1 else 0.17)
                        )
                        sub[1, axis] = min(
                            end, sub[1, axis] + span * (0.105 if mode == 1 else 0.17)
                        )
                    sub = tight(mask, sub)
                    visit(part, sub, depth + 1, mask, True)
                return
            # Surrounding components can be discontinuous in writing order.
            for j, part in enumerate(parts):
                if j == 0:
                    sub = tight(mask, b)
                else:
                    rect = {
                        "⿵": (0.17, 0.08, 0.83, 0.79),
                        "⿸": (0.23, 0, 1, 0.78),
                        "⿺": (0.22, 0.18, 1, 1),
                        "⿹": (0, 0, 0.78, 0.77),
                        "⿷": (0.27, 0.16, 0.94, 0.84),
                        "⿻": (0, 0, 1, 1),
                    }.get(op, (0.19, 0.16, 0.81, 0.84))
                    sub = b[0] + np.array(rect).reshape(2, 2) * (b[1] - b[0])
                visit(part, sub, depth + 1, mask, True)
            return
        # Unseen basic component. Map the longest known subsequences using
        # skeleton extents, falling back to stroke name for unseen origins.
        points = [np.array(atoms[i]["points"], float) for i in ids]
        frame = box(np.vstack(points))
        frame[0] -= 4
        frame[1] += 4
        pos = 0
        while pos < len(ids):
            # If a full template left a stroke empty, force a proper subspan.
            stop = len(ids) - int(
                mode == 6 and depth == 0 and pos == 0 and len(ids) > 1
            )
            while stop > pos + 1 and not available(key(ids[pos:stop]), k, ids[pos:stop]):
                stop -= 1
            sub = box(fit(np.vstack(points[pos:stop]), frame, b))
            pad = np.maximum(12, (58 - (sub[1] - sub[0])) / 2)
            sub = np.clip(sub + np.array([-pad, pad]), b[0], b[1])
            emit(ids[pos:stop], sub, mask, True)
            pos = stop

    ids = list(range(len(atoms)))
    frame = np.array(ink.bounds).reshape(2, 2)
    # In the P0 experiment only the proven direct operands use the IDS
    # pool. Remaining slots use the independent stroke-order index.
    strict = strict_operands.get()
    if strict:
        if mode >= 4:
            raise ValueError("cannot change the direct operand layout")
        remainder = ids.copy()
        rest = ink
        for operand in strict:
            group = operand.ids
            region = operand.region
            b = np.array(region.bounds).reshape(2, 2)
            mask = raster([np.asarray(ring.coords) + [0, 110]
                           for p in getattr(region, "geoms", [region])
                           for ring in [p.exterior, *p.interiors]])
            (err, c, i), first = pick(key(group), b, mask, avoid, k,
                                      slots=group, candidates=operand.pool)
            plans.append((group, b, err, c, i, first))
            remainder = [j for j in remainder if j not in group]
            rest = rest.difference(region)
        if remainder:
            if rest.is_empty:
                raise ValueError("missing other operand")
            mask = raster([np.asarray(ring.coords) + [0, 110]
                           for p in getattr(rest, "geoms", [rest])
                           for ring in [p.exterior, *p.interiors]])
            visit(remainder, np.array(rest.bounds).reshape(2, 2), 1, mask)
        return plans, fixed
    glyph = catalog["models"][k]["glyph"]
    if lookup.get() == "regions":
        from components import detached_layout
        from engine.native_regions import restore
        groups = detached_layout(k, atoms, catalog["models"], ink)
        if not groups and ink.geom_type != "MultiPolygon":
            raise ValueError("no detached layout")
        for group, region in groups or [(ids, ink)]:
            native = restore([sequence[i][0] for i in group], region)
            if native:
                # The original crossings supply exact boxes. Retrieve each
                # guide in that box, avoiding a donor's unrelated placement.
                for i, part in zip(group, native, strict=True):
                    mask = raster([np.asarray(part.exterior.coords) + [0, 110]])
                    emit([i], np.array(part.bounds).reshape(2, 2), mask, False)
                continue
            if not groups:
                raise ValueError("no detached layout")
            mask = raster([np.asarray(r.coords) + [0, 110]
                           for p in getattr(region, "geoms", [region])
                           for r in [p.exterior, *p.interiors]])
            b = np.array(region.bounds).reshape(2, 2)
            pool = list(eligible(indexed(key(group)), k, group))
            if not pool:
                raise ValueError("no independent template")
            standalone = [(c,i) for c,i in pool if len(seq(c)) == len(group)]
            if standalone and len(group) == 2:
                pool = standalone
            if len(pool) > 200:
                pool = choices(key(group), k, group) + standalone
            (err, c, i), first = pick(key(group), b, mask, avoid, k, slots=group, candidates=pool)
            plans.append((group, b, err, c, i, first))
        return plans, fixed
    rows = inserted_rows(ink, atoms, glyph, k)
    if rows and mode < 4:
        outer, inner, low, high = rows
        visit(outer, frame, 1, target)
        sub = frame.copy()
        sub[:, 1] = low, high
        visit(inner, sub, 1, target)
        return plans, fixed
    regions = interleaved_regions(ink, atoms, catalog["models"], k)
    if regions and mode < 4:
        for depth, (group, region) in zip((1, 2, 2), regions):
            mask = raster([np.asarray(r.coords) + [0, 110]
                           for r in [region.exterior, *region.interiors]])
            visit(group, np.array(region.bounds).reshape(2, 2), depth, mask)
        return plans, fixed
    if mode == 5:
        glyph = catalog["models"][k]["glyph"]
        op = glyph.get("operator")
        if op not in ("⿰", "⿱"):
            raise ValueError("not a binary layout")
        groups = [
            [i for i in ids if atoms[i]["path"][0] == f"{k}[{slot}]"]
            for slot in range(2)
        ]
        if sum(map(len, groups)) != len(ids) or not all(
            g and available(key(g), k, g) for g in groups
        ):
            raise ValueError("no complete operand templates")
        candidates = []
        for pair in partitions(ink, op):
            trial = []
            for slot, (group, region) in enumerate(zip(groups, pair)):
                b = np.array(region.bounds).reshape(2, 2)
                mask = raster(
                    [
                        np.array(ring.coords) + [0, 110]
                        for polygon in getattr(region, "geoms", [region])
                        for ring in [polygon.exterior, *polygon.interiors]
                    ]
                )
                context = op, slot, glyph["operandList"][slot]
                (err, c, i), first = pick(key(group), b, mask, avoid, k, context, group)
                if region.geom_type == "MultiPolygon":
                    b = search(donor(c, i, len(group))[2], mask, b)
                    (err, c, i), first = pick(
                        key(group), b, mask, avoid, k, context, group
                    )
                if err > 0.24:
                    break
                trial.append((group, b, err, c, i, first))
            if len(trial) == 2:
                candidates.append(trial)
        if len(candidates) != 1:
            raise ValueError("no unique component partition")
        return candidates[0], fixed
    if mode == 4:
        found = detached_frame(ink)
        if not found:
            raise ValueError("ambiguous detached frame")
        parts, p, rest = found
        emit(ids[:3], np.array(p.bounds).reshape(2, 2), target, False)
        fixed = {i: np.array(g.exterior.coords[:-1]) for i, g in enumerate(parts)}
        rest_mask = raster(
            [points + [0, 110] for points, g, *_ in ls if rest.intersects(g.boundary)]
        )
        right = np.array(rest.bounds).reshape(2, 2)
        if (
            len(ids) == 5
            and rest.geom_type == "MultiPolygon"
            and len(rest.geoms) == 2
            and not any(q.interiors for q in rest.geoms)
            and sequence[3][0] in ("撇", "横折钩")
        ):
            pair = sorted(
                rest.geoms,
                key=lambda x: x.centroid.x if sequence[3][0] == "撇" else -x.area,
            )
            for slot, part in enumerate(pair, 3):
                emit([slot], np.array(part.bounds).reshape(2, 2), rest_mask, False)
                fixed[slot] = np.array(part.exterior.coords[:-1])
        else:
            visit(ids[3:], right, 1, rest_mask)
        return plans, fixed
    # Detached marks in 氵 give exact native anchors even in nested layouts.
    if len(ids) > 3 and all("氵" in atoms[i]["path"] for i in range(3)):
        dots = sorted(
            [
                r
                for r in ls
                if r[1].bounds[0] < 170
                and r[1].bounds[2] < 350
                and r[1].bounds[1] > 390
            ],
            key=lambda r: -r[1].centroid.y,
        )[:2]
        other = [r for r in ls if all(r is not d for d in dots)]
        if len(dots) == 2 and other:
            ti = min(
                other,
                key=lambda r: r[1].bounds[0] + (500 if r[1].bounds[3] < 400 else 0),
            )
            water = dots + ([ti] if ti[1].bounds[2] < 470 else [])
            rest = [r for r in ls if all(r is not d for d in water)]
            if rest:
                fixed = {i: r[0] for i, r in enumerate(water)}
                wb = box(np.vstack(list(fixed.values())))
                right = np.array(shape(rest).bounds).reshape(2, 2)
                if len(water) == 2:
                    wb[0, 1] = frame[0, 1]
                    wb[1, 0] = max(wb[1, 0], frame[0, 0] + 0.29 * np.ptp(frame[:, 0]))
                    right[0, 0] = wb[1, 0] - 0.09 * np.ptp(frame[:, 0])
                emit(ids[:3], wb, target, False)
                depth = 1 if atoms[0]["path"][0] != atoms[3]["path"][0] else 0
                visit(ids[3:], right, depth, raster([p + [0, 110] for p, *_ in rest]))
                return plans, fixed
    visit(ids, frame, 0, target)
    return plans, fixed


def run(k, mode=0, retry=None):
    raw = read(data / "font-inputs" / ("%x.json" % ord(k)))["path"]
    ls = parse(raw)
    ink = shape(ls)
    ns = np.vstack([n for *_, n in ls])
    target = raster([p + [0, 110] for p, *_ in ls])
    if isinstance(retry, dict):
        plans, fixed = [], {}
        for m in retry["matches"]:
            ids = [j - 1 for j in m["slots"]]
            b = np.array(m["bounds"])
            if retry["slot"] in m["slots"]:
                key = tuple(seq(k)[j] for j in ids)
                (err, c, i), first = pick(
                    key, b, target, set(), k, slots=ids, candidates=retry["pool"]
                )
            else:
                err, c, i = m["score"], m["char"], m["source"] - 1
                if c == "骨架":
                    c = None
                first = (err, c, i)
            plans.append((ids, b, err, c, i, first))
            for slot, points in m.get("anchors", {}).items():
                fixed[int(slot)] = np.asarray(points)
    else:
        plans, fixed = layout(k, ls, ink, target, mode)
    if retry and not isinstance(retry, dict):
        original, slots, avoid = retry
        # Keep unrelated donors, including their original affine boxes.
        if fixed or any(m["char"] == "骨架" for m in original):
            raise ValueError("fixed anchors")
        replacement = [plan for plan in plans if set(plan[0]) <= slots]
        if (
            not replacement
            or set().union(*(set(plan[0]) for plan in replacement)) != slots
        ):
            raise ValueError("unaligned retry")
        plans = []
        for m in original:
            ids = [i - 1 for i in m["slots"]]
            if slots.intersection(ids):
                if not slots.issuperset(ids):
                    raise ValueError("partial block")
                continue
            c, i = m["char"], m["source"] - 1
            plans.append(
                (ids, np.array(m["bounds"]), m["score"], c, i, (m["score"], c, i))
            )
        for ids, b, err, c, i, first in replacement:
            if avoid:
                key = tuple(seq(k)[j] for j in ids)
                candidates = next((op.pool for op in strict_operands.get() if op.ids == ids), None)
                (err, c, i), first = pick(key, b, target, avoid, k, slots=ids, candidates=candidates)
                if (c, i) in avoid:
                    raise ValueError("no alternative")
            plans.append((ids, b, err, c, i, first))
    paths = [None] * len(seq(k))
    guides = paths.copy()
    matches = []
    cuts = []
    locks = {}
    targets = None
    names = [s[0] for s in seq(k)]
    for ids, b, err, c, i, first in plans:
        n = len(ids)
        if c is None:
            slot = ids[0]
            points = np.array(structures[k][slot]["points"], float)
            guides[slot] = fit(points, box(points) + [[-1, -1], [1, 1]], b)
            stroke = LineString(guides[slot]).buffer(25, join_style="mitre")
            paths[slot] = [np.array(stroke.exterior.coords[:-1])]
            matches.append(
                dict(
                    char="骨架",
                    source=1,
                    target=slot + 1,
                    slots=[slot + 1],
                    count=1,
                    score=1.0,
                    classes=["缺少同型模板"],
                    bounds=b.tolist(),
                )
            )
            continue
        if c == k:
            raise ValueError("self template: " + k)
        if not permitted(k, ids, c, i):
            raise ValueError("incompatible transfer layout")
        if c in promoted:
            approval = dict(
                sha256=promoted[c]["sha256"],
                via="recursive-quad",
            )
        else:
            _, h, kind = approved[c]
            approval = dict(sha256=h, via=kind)
        src, a, _ = donor(c, i, n)
        matches.append(
            dict(
                char=c,
                approval=approval,
                template_source=provenance(c, i, n),
                source=i + 1,
                target=ids[0] + 1,
                slots=[j + 1 for j in ids],
                count=n,
                score=round(err, 3),
                classes=signature(c, i, n),
                outline_classes=[" · ".join(v) for v in outline.vectors[c][i : i + n]]
                if outline
                else [],
                anchors={j: fixed[j].tolist() for j in ids if j in fixed},
                risks=donor_risks(c, i, n),
                alternative=dict(
                    char=first[1],
                    source=first[2] + 1,
                    score=round(first[0], 3),
                    risks=donor_risks(first[1], first[2], n),
                )
                if first[1:] != (c, i)
                else None,
                bounds=b.tolist(),
            )
        )
        for h, stroke in enumerate(src):
            paths[ids[h]] = [fit(p, a, b) for p, *_ in stroke]
            guides[ids[h]] = fit(np.array(glyph(c)["medians"][i + h]), a, b)
        for h, (left, top) in enumerate(zip(ids, ids[1:])):
            if (
                top != left + 1
                or left in fixed
                or top in fixed
                or names[left] != "竖"
                or not names[top].startswith("横折")
            ):
                continue
            for seam in shoulders(
                adjacency(src[h]), adjacency(src[h + 1]), shared=True
            ):
                if targets is None:
                    boundary = adjacency(ls)
                    targets = list(shoulders(boundary, boundary))
                projected = fit(seam, a, b)
                pair = match_shoulder(projected, targets, ink)
                if pair is not None:
                    locks[tuple(map(tuple, projected))] = pair
                    locks[tuple(map(tuple, projected[::-1]))] = pair[::-1]
        polys = [shape(s) for s in src]
        for h, s in enumerate(src):
            for _, _, lines, _ in s:
                for u, v in lines:
                    if np.linalg.norm(v - u) < 6:
                        continue
                    if any(
                        m != h and g.distance(Point((u + v) / 2)) < 1
                        for m, g in enumerate(polys)
                    ):
                        cuts.append(fit(np.array([u, v]), a, b))
    for i, p in fixed.items():
        guides[i] = fit(guides[i], box(np.vstack(paths[i])), box(p))
        paths[i] = [p]
    assert all(paths)
    return raw, ink, ns, target, paths, guides, matches, cuts, locks
