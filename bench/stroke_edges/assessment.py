"""Study individual edge distributions. None of these findings grants admission."""

from collections import defaultdict

from bench.horizontal_ab import TURN
from bench.horizontal_edges import DEST
from engine.admission import read

from .distribution import MIN_CHARS, Limits, Series
from .extract import documents
from .horizontal import apply, apply_bridge, rail_limits
from .roles import role


def segments(record, index):
    edge = record["edges"][index]
    runs = edge.get("visible")
    prefix = (record["name"], *record["five"], len(record["edges"]), index)
    if runs is None:
        yield (*prefix, "whole"), edge
    else:
        for idx, (start, length, metric) in enumerate(runs):
            yield (
                (
                    *prefix,
                    "part",
                    len(runs),
                    idx,
                    start == 0,
                    start + length == len(edge["path"]),
                ),
                metric,
            )


def eligible(doc, r):
    return (
        doc["state"] == "通过"
        and not r["rejected"]
        and not r["bugs"]
        and not r.get("overlap")
        and not r.get("crossEdge")
        and not r.get("error")
    )


def untraced(edge):
    return any(cmd[0] == "?" for cmd in edge["path"])


def shared_bridge(edge):
    path = edge["path"]
    return (
        edge["sources"]
        and path[0][0] in ("L", "Q")
        and path[-1][0] in ("L", "Q")
        and not untraced(edge)
    )


def bridge_key(r, i):
    return (r["name"], *r["five"], len(r["edges"]), i)


def calibrate():
    seams = defaultdict(list)
    pools = defaultdict(list)
    for doc in documents():
        for r in doc.get("strokes", []):
            if not eligible(doc, r):
                continue
            for i, edge in enumerate(r["edges"]):
                if untraced(edge) or edge["seam"] >= TURN:
                    continue
                if shared_bridge(edge):
                    seams[bridge_key(r, i)].append((edge["seam"], doc["char"]))
                for k, m in segments(r, i):
                    pools[k].append((doc["char"], m))
    return {k: Limits(rows) for k, rows in pools.items()}, {
        k: Series(x) for k, x in seams.items()
    }


def diagnose(doc, r, stroke, limits, cap, rails, seams):
    char = doc["char"]
    issues = set()
    missing = set()
    if r.get("error"):
        return "证据不足", [r["error"]]
    if r.get("crossEdge"):
        issues.add(r["crossEdge"]["rule"])
    if r.get("overlap"):
        issues.add("三角重叠")
    if r["rejected"]:
        issues.add("人工指出")
    apply(r, cap)
    if not any(e.get("visible", True) for e in r["edges"]):
        missing.add("无独立外缘")
    for i, edge in enumerate(r["edges"]):
        edge["role"] = role(r["name"], r["five"], i, r["edges"], doc["medians"][stroke])
        if shared_bridge(edge):
            if r["name"] == "横" and edge["role"] in ("上缘", "下缘"):
                apply_bridge(edge, rails.get((char, r["five"][0], i == 0)))
            pool = seams.get(bridge_key(r, i))
            if (
                "seamLimit" not in edge
                and pool
                and len(pool.by_char) - int(char in pool.by_char) >= MIN_CHARS
            ):
                edge["seamLimit"] = round(pool.fence(char)[1], 5)
            if "seamLimit" not in edge:
                missing.add("接缝样本不足")
            elif edge["seam"] > edge["seamLimit"] + 0.01:
                issues.add("接缝超限")
        if edge["seam"] >= TURN:
            issues.add("接缝急转")
        if untraced(edge):
            missing.add("来源未明")
        for k, m in segments(r, i):
            if "rule" in m:
                if m.get("flag"):
                    issues.add(m["flag"])
                continue
            stats = limits[k].check(char, m) if k in limits else [0]
            m["limits"] = stats
            if stats[0] < MIN_CHARS:
                missing.add("同类样本不足")
            else:
                issues.update(stats[3])
    state = "几何疑点" if issues else "证据不足" if missing else "测项符合"
    return state, sorted(issues) + sorted(missing)


def assessed():
    limits, seams = calibrate()
    rails = rail_limits(read(DEST / "bridges.json")["rows"])
    cap = read(DEST / "index.json")["stats"]["upper"]
    for doc in documents():
        for i, r in enumerate(doc.get("strokes", [])):
            r["status"], r["notes"] = diagnose(doc, r, i, limits, cap, rails, seams)
        yield doc
