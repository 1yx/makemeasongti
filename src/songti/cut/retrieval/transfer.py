"""Index donor blocks, filter by placement and rank the compatible samples."""

import functools
import hashlib
import json
import math
from collections import Counter, defaultdict
from contextvars import ContextVar

import cv2 as cv
import numpy as np

from songti.cut.joins.ownership import inspect as ownership_checks
from songti.cut.library import active_library
from songti.cut.retrieval.components import direct_slot
from songti.cut.retrieval.islands import supported_operand
from songti.cut.retrieval.order_index import SequenceIndex, spatial_slot
from songti.cut.retrieval.spatial_retry import consistent, envelopes, relations
from songti.cut.retrieval.template_priority import choose_component, contains_bridge
from songti.files import filename, verified
from songti.geometry import parse, shape


def seq(k):
    return active_library().sequences[k]


def signature(k, i, n):
    return tuple(active_library().trends.get((k, t), "未索引") for t in range(i, i + n))


def box(pts):
    return np.array([pts.min(0), pts.max(0)])


def fit(p, a, b):
    """Map one box to another, centering a guide with no extent along an axis."""
    span = a[1] - a[0]
    if span[0] == 0 or span[1] == 0:
        relative = (p - a[0]) / np.where(span == 0, 1, span)
        return np.where(span == 0, 0.5, relative) * (b[1] - b[0]) + b[0]
    return (p - a[0]) / span * (b[1] - b[0]) + b[0]


# Work in (x,y+110), y up.
@functools.lru_cache(500)
def glyph(k):
    lib = active_library()
    record = lib.templates[k]
    path = lib.data / "templates/glyphs" / filename(k)
    loaded = json.loads(verified(path, record["sha256"]))
    if loaded["char"] != k:
        raise ValueError("Template identifier mismatch")
    return loaded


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
    return SequenceIndex(active_library().catalog, active_library().sources.rows)


def indexed(key):
    mode = lookup.get()
    if mode == "component":
        return active_library().sources.get(key, ())
    if mode in ("order", "regions"):
        return active_library().patterns.get(tuple(s[0] for s in key), ())
    return skeleton_index().get(key)


@functools.lru_cache(8192)
def median_boxes(c):
    return envelopes(glyph(c)["medians"])


@functools.lru_cache(2048)
def target_relations(k, ids):
    boxes = envelopes(active_library().structures[k][j]["points"] for j in ids)
    return None if boxes is None else relations(boxes)


@functools.lru_cache(65536)
def spatial_match(k, ids, c, i):
    expected = target_relations(k, ids)
    boxes = median_boxes(c)
    if expected is None or boxes is None or i < 0 or i + len(ids) > len(boxes):
        return False
    return consistent(expected, relations(boxes[i : i + len(ids)]))


def permitted(k, ids, c, i):
    if c == k or active_library().positions.conflicts(k, ids, c, i):
        return False
    if len(ids) == 1 or spatial_match(k, tuple(ids), c, i):
        return True
    return lookup.get() == "regions" and supported_operand(k, ids, c, i)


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
        pool = list(eligible(active_library().patterns[(key[0][0],)], target, slots))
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
    for c, i in active_library().patterns[tuple(s[0] for s in key)]:
        if (c, i) == original or not permitted(k, ids, c, i):
            continue
        label = " · ".join(active_library().outline.vectors[c][i + offset])
        groups[label].append((c, i))
    role = active_library().outline.roles[k][slot - 1]

    observed = checks[slot - 1].get("features")
    hint = checks[slot - 1].get("head_hint")
    flat = checks[slot - 1].get("flat_ends", (False, False))

    def rank(label):
        vec = label.split(" · ")
        # Prefer a supported model that preserves the measured body.
        # Do not penalize a hidden decoration as if it were observable.
        distance = 0
        if observed:
            distance = 4 * (observed[0] != vec[0])
            for t in (1, 2):
                distance += observed[t + 2] != vec[t + 2]
                if observed[t + 2] == "无" or flat[t - 1]:
                    distance += observed[t] != vec[t]
        refs = active_library().outline.independent(k, key[offset][0], vec)
        if vec[0] == "变宽垂竖" and len(refs) < 2:
            refs = active_library().outline.independent(k, key[offset][0], ["垂竖", *vec[1:]])
        return (
            len(refs) < 2,
            label == prior,
            distance,
            bool(hint and vec[1] != hint["serif"]),
            not any(
                active_library().outline.classes[c][i + offset] == role for c, i in groups[label]
            ),
            not exact.intersection(groups[label]),
            -len(groups[label]),
            label,
        )

    for label in sorted(groups, key=rank):
        pool = sorted(exact.intersection(groups[label])) or groups[label]
        yield label, pool[:: max(1, len(pool) // 40)][:50]


@functools.lru_cache(8192)
def provenance(c, i, n):
    record = active_library().templates[c]
    if n > 1 and record.get("seams") and contains_bridge(record["seams"], donor(c, i, n)[0]):
        return "人工确认桥"
    return record["priority"]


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
    pool = (
        list(eligible(candidates, target, slots))
        if candidates is not None
        else choices(key, target, slots)
    )
    preferred = set()
    if context and lookup.get() in ("component", "spatial"):
        placement = direct_slot if lookup.get() == "component" else spatial_slot
        operator, slot, component = context
        preferred = {
            (c, i)
            for c, i in eligible(indexed(key), target, slots)
            if placement(
                active_library().catalog["models"],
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
    if active_library().outline and slots is not None:
        roles = [active_library().outline.roles[target][j] for j in slots]
        compatible = [
            (c, i)
            for c, i in pool
            if all(
                not r or active_library().outline.classes[c][i + t] == r
                for t, r in enumerate(roles)
            )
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
        machine = active_library().templates[k]["kind"] != "human"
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
