"""Keep the established rail, cap, and multi-curve tests for the horizontal family."""

from bench.horizontal_check import samples
from bench.horizontal_vectors import Segment
from bench.short_horizontal import measure_edge


def apply(record, cap):
    if record["name"] != "横":
        return
    edges = record["edges"]
    form, _, tail, head_cover, tail_cover = record["five"]
    low = min(
        range(len(edges)),
        key=lambda j: edges[j]["path"][-1][1] - edges[j - 1]["path"][-1][1],
    )
    if form != "齐横" or low != (4 if tail == "有" else 2) or low >= len(edges) - 1:
        return
    width = edges[-1]["path"][-1][2] - edges[low]["path"][-1][2]
    if width <= 0:
        return
    wires = [edge["path"] for edge in edges]
    checks = {0: 0, low: 4}
    if head_cover == "无" and low + 2 == len(edges):
        checks[low + 1] = 5
    if low == 4:
        checks.update({1: 1, 2: 2})
        if tail_cover == "无":
            checks[3] = 3
    for i, rule in checks.items():
        edge = edges[i]
        spans = edge.get("visible", [[0, len(wires[i]), edge]])
        for start, count, m in spans:
            seq = wires[i][start : start + count]
            if rule == 2 and any(cmd[0] not in ("L", "Q") for cmd in seq):
                continue
            a = wires[i][start - 1][1:3] if start else wires[i - 1][-1][1:3]
            chain = []
            prev = complex(*a)
            for cmd in seq:
                end = complex(*cmd[1:3])
                chain.append(
                    Segment(prev, end, complex(*cmd[3:]) if len(cmd) == 5 else None)
                )
                prev = end
            # Transitions are defined on an intact cap; a shared seam can
            # shorten a cap without changing the exposed straight/curved rail.
            if rule in (3, 5) and edge.get("sources"):
                continue
            p = samples([[["L", *a]], seq], 1)
            z = measure_edge(rule, p, width, cap, segments=chain)
            m["rule"] = [
                "水平上缘",
                "上升直边",
                "直线或光滑微弧",
                "回收弧",
                "水平下缘",
                "左端直边",
            ][rule]
            if rule == 2:
                m["bowLimit"] = round(cap * 100, 5)
            if not z["ok"]:
                m["flag"] = (
                    "衔接不光滑"
                    if rule == 2 and not z["smooth"]
                    else "局部内凹"
                    if rule == 2 and not z["outward"]
                    else "弓高比"
                    if rule == 2 and z["bow"] > cap
                    else m["rule"] + "偏离"
                )


def rail_limits(rows):
    # Upper/lower fences were learned from the horizontal archive with the
    # whole target character held out. Never import its actual decisions.
    return {
        (k[0], r["form"], r["upper"]): r["limits"]
        for k, values in rows.items()
        for r in values
        if "limits" in r
    }


def apply_bridge(edge, limits):
    if not limits or not edge.get("visible") or len(edge["visible"]) != 2:
        return
    first, second = edge["visible"]
    if first[0] != 0 or second[0] + second[1] != len(edge["path"]):
        return
    if any(
        c[0] not in ("L", "Q")
        for c in edge["path"][: first[1]] + edge["path"][second[0] :]
    ):
        return
    if limits.get("angle") is not None:
        edge["seamLimit"] = limits["angle"]
    if limits.get("bow") is not None:
        for _, _, metric in edge["visible"]:
            metric["arcCap"] = round(limits["bow"] * 100, 5)
