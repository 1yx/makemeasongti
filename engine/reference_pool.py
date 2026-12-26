"""Promote independently verified strokes, never whole transfer donors."""
from collections import Counter, defaultdict
from itertools import combinations
import json
import subprocess

import numpy as np
from shapely.errors import GEOSException

from engine.admission import digest, read
from engine.contour_model import fit, score
from engine import exposed_edges
from engine.outline_bank import append_sample
from engine.rejected_layout import conflicts, geometry, reference_allowed, repair_proof

SHORTAGE = {"缺少同类样本", "仅有一笔独立样本"}
LIMIT = 5
CAPACITY = 10  # Each comparison draws at most five different characters.


RECHECK_NAMES = {"竖", "撇", "横撇", "横折钩", "竖折折钩", "撇折", "平点", "撇点", "横折折撇", "竖提"}


def load_candidate(folder, k):
    detail = folder / "detail"
    cut = read(detail / f"{k}.json")
    gate = cut["outline_gate"]
    if not gate["passed"]:
        return cut, None, None
    raw = (folder / "glyphs" / f"{k}.json").read_bytes()
    glyph = json.loads(raw)
    failure = detail / f"{k}-qa-error.json"
    if failure.exists():
        error = read(failure)
        if (error["char"] != k or error["glyph_sha256"] != digest(raw)
                or glyph.get("char") != k or (detail / f"{k}-qa.json").exists()):
            raise ValueError("验收异常记录不一致 " + k)
        return cut, glyph, None
    qa = read(detail / f"{k}-qa.json")
    n = len(cut["names"])
    if (glyph.get("char") != k or qa["verdict"].get("char", k) != k
            or qa["verdict"]["glyph_sha256"] != digest(raw)
            or not n or not all(len(a) == n for a in (
                glyph["strokes"], glyph["medians"], gate["checks"], qa["shape_checks"]))
            or any(m["char"] == k for m in cut["matches"])
            or any(c == k for rows in (gate["checks"], qa["shape_checks"])
                   for row in rows for c, _ in row.get("references", []))):
        raise ValueError("候选版本、笔数或独立性校验失败 " + k)
    return cut, glyph, qa


def ambiguous_head(row, vec, glyph, index):
    options = [o["features"] for o in row.get("candidates", [])
               if o["features"] != vec and (not o["reason"] or o["reason"] in SHORTAGE)]
    if not options:
        return False
    # Old audits predate cap evidence. Only resolve a disagreement confined
    # to the head serif, and only on the signed, final geometry.
    if (row["name"] != "竖提" or vec[1] != "直" or vec[3] != "有"
            or any(v[:1]+v[2:] != vec[:1]+vec[2:] for v in options)):
        return True
    from engine.segment_checks import straight_cap
    parts = geometry(glyph["strokes"])
    return not straight_cap(parts.pop(index), parts)


def inspect_candidate(k, cut, glyph, qa, history):
    if glyph is None:
        return "切分待复核", []
    if qa is None:
        return "执行异常", []
    q, v = qa["quad_checks"], qa["verdict"]
    m = q["measurements"]
    n = len(glyph["strokes"])
    if (q["issues"] or m.get("invalid") or not m.get("shape") or not m.get("pairs")
            or m["ref_count"] != n or m["strokes"] != n
            or len(m["pairs"]) != n or any(p["stroke"] != i or p["ref"] != i
            for i, p in enumerate(m["pairs"], 1))):
        return "四象限待复核", []
    gate = cut["outline_gate"]
    if (v["blocking"] or qa["ownership_checks"] or v.get("missing_evidence")
            or gate.get("rejected_layout") or any(s.get("status") != "ok"
            for s in v.get("shoulder_checks", []))):
        return "阻断或证据不足", []
    if history and not all(history.values()):
        return "驳回证据不足", []
    rejected = history and (v["glyph_sha256"] in history
                            or conflicts(history, geometry(glyph["strokes"])))
    state = ("人工驳回" if rejected else "通过" if v["verdict"] == "machine_pass"
             else "验收待复核")
    if set(v["reasons"]) - {"stroke_shape"} or any(
        not c.get("stroke") for c in v["stroke_checks"]
    ):
        return state, []
    if history and state != "通过" and any(not rec["strokes"] for rec in history.values()):
        return state, []
    if state == "通过" and history and not repair_proof(history, glyph):
        return "驳回证据不足", []
    bad = {c["stroke"] for c in v["stroke_checks"] if c.get("detail") not in SHORTAGE}
    eligible = []
    for i, (name, row, shape) in enumerate(zip(cut["names"], gate["checks"],
                                                qa["shape_checks"], strict=True), 1):
        vec = row.get("features")
        if (row["stroke"] != i or shape["stroke"] != i or row["name"] != name
                or shape["name"] != name or i in bad or row.get("reason")
                or shape["detached"] or not vec or len(vec) != 5
                or any(x not in ("有", "无") for x in vec[2:])
                or vec[1] not in ("有", "无", "直", "弧") or not vec[0]
                or vec != shape.get("features") or row.get("inferred", vec) != vec
                or ambiguous_head(row, vec, glyph, i-1)
                or row.get("segment_error") or shape.get("segment_error")
                or (shape["reason"] and shape["reason"] not in SHORTAGE)
                or (shape["suspect"] and shape["reason"] not in SHORTAGE)
                or (i in v.get("suspect_strokes", []) and shape["reason"] not in SHORTAGE)
                or (rejected and not reference_allowed(history, i, glyph["strokes"][i-1]))):
            continue
        eligible.append((name, tuple(vec), i, shape["reason"]))
    return state, eligible


def group(label):
    return label[1], tuple(label[2])


def sample(bank, index):
    points, *rest = bank["records"][index]
    return (np.asarray(points), *rest), bank["edges"][index]


def agrees(records, vec):
    """Each member must fit a model made exclusively from the other characters."""
    if len(records) < 3:
        return False
    try:
        for i, (record, edge) in enumerate(records):
            peers = records[:i] + records[i+1:]
            if score(fit([r for r, _ in peers], vec[0]), record, vec[0])["reason"]:
                return False
            if exposed_edges.check(edge, exposed_edges.fit([e for _, e in peers]), vec):
                return False
        return True
    except (ValueError, GEOSException, FloatingPointError):
        return False


def select(anchors, candidates, vec, limit=LIMIT):
    """Keep pins first. Bootstrap sparse groups with distinct, mutually consistent peers."""
    chosen = []
    if len({x["char"] for x in candidates}) != len(candidates):
        raise ValueError("duplicate character in candidate group")
    records = list(anchors)
    if len(records) < 2:
        need = 3 - len(records)
        # Bound cubic work for very large groups. Try successive windows, not
        # just the first few characters in Unicode order.
        for start in range(0, len(candidates), 10):
            for trial in combinations(candidates[start:start+12], need):
                if agrees(records + [x["sample"] for x in trial], vec):
                    chosen.extend(trial)
                    records.extend(x["sample"] for x in trial)
                    break
            if chosen:
                break
        if not chosen:
            return []
    for item in candidates:
        if len(records) >= limit:
            break
        if any(x["char"] == item["char"] for x in chosen):
            continue
        if agrees(records + [item["sample"]], vec):
            chosen.append(item)
            records.append(item["sample"])
    return chosen


def expand(bank, latest, rules, rnd):
    capacity = CAPACITY if bank.get("version") == 15 else LIMIT
    members = defaultdict(list)
    occupied = set()
    spans = set(bank.get("span_peers", ()))
    for j, label in enumerate(bank["labels"]):
        if j not in spans:
            members[group(label)].append(j)
        occupied.add((label[0], label[3]))
    hooks = {}
    by_group = defaultdict(dict)
    states, counts = {}, Counter()
    for k, (folder, origin) in latest.items():
        cut, glyph, qa = load_candidate(folder, k)
        state, slots = inspect_candidate(k, cut, glyph, qa, rules.get(k))
        states[k] = state
        for name, vec, i, reason in slots:
            key = name, vec
            ids = members[key]
            if ("human_hooks" in bank and state == "通过" and name == "竖折折钩"
                    and not reason and vec[3:] == ("无", "无") and (k, i) not in occupied
                    and len(glyph["medians"][i-1]) >= 2):
                hooks[k, i] = [k, i, list(vec), glyph["strokes"][i-1], qa["verdict"]["glyph_sha256"]]
            if (len(ids) >= capacity or (k, i) in occupied
                    or any(bank["labels"][j][0] == k for j in ids)):
                continue
            rank = (bool(reason), state != "通过", i)
            if k not in by_group[key] or rank < by_group[key][k]["rank"]:
                by_group[key][k] = dict(char=k, slot=i, rank=rank, source_round=origin,
                                       glyph_sha256=qa["verdict"]["glyph_sha256"])
    # Historical QA rows predate the current head classification. Require
    # the same dimensions on the final paths before admitting a vote.
    files = {k: str(latest[k][0] / "glyphs" / f"{k}.json")
             for (name, _), pool in by_group.items() if name in RECHECK_NAMES for k in pool}
    files.update({k: str(latest[k][0] / "glyphs" / f"{k}.json") for k, _ in hooks})
    fresh = json.loads(subprocess.check_output(
        ["node", "engine/outline_labels.mjs"],
        input=json.dumps(dict(files=files, targets="")).encode()))["vectors"] if files else {}
    if "human_hooks" in bank:
        # Rebuild from current, independently passed versions. Discard stale slots.
        bank["recursive_hooks"] = []
        for (k, i), item in sorted(hooks.items()):
            if fresh[k][i-1] != item[2]:
                continue
            if digest((latest[k][0] / "glyphs" / f"{k}.json").read_bytes()) != item[4]:
                raise ValueError("候选在筛选期间变化 " + k)
            bank["recursive_hooks"].append(item)
    added, groups = [], []
    for (name, vec), pool in sorted(by_group.items()):
        ids = members[name, vec]
        candidates = []
        for item in sorted(pool.values(), key=lambda x: (x["rank"], x["char"])):
            k, i = item["char"], item["slot"]
            if name in RECHECK_NAMES and fresh[k][i-1] != list(vec):
                counts["旧五维与当前轮廓不符"] += 1
                continue
            raw = (latest[k][0] / "glyphs" / f"{k}.json").read_bytes()
            if digest(raw) != item["glyph_sha256"]:
                raise ValueError("候选在筛选期间变化 " + k)
            glyph = json.loads(raw)
            poly = geometry([glyph["strokes"][i-1]])[0]
            if (poly.is_empty or poly.geom_type != "Polygon" or not poly.is_valid
                    or poly.interiors or len(glyph["medians"][i-1]) < 2):
                counts["轮廓或中线无效"] += 1
                continue
            one = dict(labels=[], records=[], edges=[], profiles=[], originals={})
            try:
                append_sample(one, k, i, name, list(vec), glyph)
            except (GEOSException, ValueError, FloatingPointError):
                counts["轮廓无法注册"] += 1
                continue
            candidates.append(dict(item, sample=sample(one, 0), one=one))
        selected = select([sample(bank, j) for j in ids], candidates, vec, limit=capacity)
        peers = [[bank["labels"][j][0], bank["labels"][j][3]] for j in ids]
        peers.extend([x["char"], x["slot"]] for x in selected)
        groups.append(dict(name=name, features=vec, before=len(ids), candidates=len(pool),
                           registered=len(candidates), added=len(selected), references=peers))
        for item in selected:
            one = item["one"]
            bank.setdefault("ratios", {})[str(len(bank["labels"]))] = one["ratios"]["0"]
            if one["originals"]:
                bank["originals"][str(len(bank["labels"]))] = one["originals"]["0"]
            for field in ("labels", "records", "profiles", "edges"):
                bank[field].extend(one[field])
            added.append(dict(char=item["char"], slot=item["slot"], name=name, features=vec,
                              source_round=item["source_round"], round=rnd,
                              glyph_sha256=item["glyph_sha256"],
                              peers=[p for p in peers if p[0] != item["char"]]))
    bank.setdefault("promotions", []).extend(added)
    return dict(states=states, counts=Counter(states.values()), added=added,
                groups=groups, skipped=counts, total=len(bank["labels"]))
