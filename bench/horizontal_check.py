"""Refresh the read-only horizontal review with python -m bench.horizontal_check."""

import hashlib
import json
import subprocess
from collections import Counter
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np

from bench.font_bugs import FontBugs
from bench.horizontal_ab import OUT, TURN, Native, compare
from bench.horizontal_bridges import FONT, measure_batch
from bench.horizontal_edges import DEST, dump, inspect_edges
from bench.horizontal_vectors import edge_segments, paths, point
from bench.short_horizontal import measure_edge
from engine.admission import read

REPLAY = Path("build/rail_diagnosis")


def common(f):
    return 5 if f[0] == "类似提" else 6 if f[2] == "有" else 4


def samples(edges, i):
    p = np.array(edges[i - 1][-1][1:3])
    points = [p]
    for cmd in edges[i]:
        end = np.array(cmd[1:3])
        if len(cmd) == 5:
            u = np.arange(1, 25)[:, None] / 24
            points.extend((1 - u) ** 2 * p + 2 * u * (1 - u) * cmd[3:] + u * u * end)
        else:
            points.append(end)
        p = end
    return np.array(points)


def check(b, f, cap, replay=False):
    edges = b["edges"]
    n = len(edges)
    ref = common(f)
    result = {}
    if not n:
        return {"count": "未定位"}
    lo = min(range(n), key=lambda j: edges[j][-1][1] - edges[j - 1][-1][1])
    if n != ref:
        result["count"] = (
            "头部覆盖"
            if f[3] == "有" and lo == ref - 2 and lo < n - 1
            else "尾部覆盖"
            if f[4] == "有" and lo == n - 2 and lo >= ref - 2
            else "边数不同"
        )
    if f[0] != "齐横" or lo != ref - 2 or lo + 1 >= n:
        return result
    w = edges[-1][-1][2] - edges[lo][-1][2]
    if w <= 0:
        result["count"] = "笔宽异常"
        return result
    if ref == 6 and n == ref and f[4] == "无" and all(c[0] != "?" for c in edges[2]):
        p = samples(edges, 2)
        z = measure_edge(2, p, w, cap, segments=edge_segments(b["path"], p))
        reason = (
            "符合"
            if z["ok"]
            else "衔接不光滑"
            if not z["smooth"]
            else "局部内凹"
            if not z["outward"]
            else "弓高超限"
            if z["bow"] > cap
            else "方向偏离"
        )
        result["third"] = [
            reason,
            round(z["bow"] * 100, 5),
            round(z["maxTurn"], 5),
            z["segments"],
        ]
    if replay:
        checks = [(0, 0), (lo, 4)]
        if f[3] == "无" and n == ref:
            checks.append((n - 1, 5))
        if ref == 6:
            checks.append((1, 1))
            if f[4] == "无":
                checks.append((3, 3))
        problems = []
        for j, rule in checks:
            if not measure_edge(rule, samples(edges, j), w, cap)["ok"]:
                problems.append(
                    ["上缘", "上升边", "下降边", "回收弧", "下缘", "左端"][rule]
                )
        if ref == 4 and f[4] == "无":
            p = samples(edges, 1)
            angle = np.degrees(np.arctan2(*(p[-1] - p[0])[::-1]))
            if abs(angle + 90) > 1 or np.ptp(p[:, 0]) > 0.02 * w:
                problems.append("右缘")
        if problems:
            result["rails"] = problems
    return result


def bridge_info(rows):
    checked = [r for r in rows if not r.get("fontBugRail")]
    bad = [r for r in checked if False in r["smooth"]]
    info = {}
    if any(None in r["smooth"] for r in checked):
        info["unknown"] = True
    if bad:
        r = max(bad, key=lambda r: max(r["angles"]))
        info["bridge"] = [
            r["upper"],
            r["angles"],
            r["limits"]["angle"],
            r["bridge"]["path"],
            r["neighbor"],
        ]
    return info


def replays(cap, limits):
    files = sorted((REPLAY / "regress-final/detail").glob("*-qa.json")) + sorted(
        REPLAY.glob("?-final/detail/?-qa.json")
    )
    if not files:
        raise FileNotFoundError(REPLAY)
    inputs = []
    for file in files:
        name = file.name.removesuffix("-qa.json")
        seq = [[s["name"]] for s in read(file)["shape_checks"]]
        strokes = read(file.parent.parent / "glyphs" / f"{name}.json")["strokes"]
        if len(strokes) != len(seq):
            raise ValueError(name)
        inputs.append((name, {"seq": seq, "paths": strokes}))
    lines = subprocess.run(
        ["node", "engine/classify_cut.mjs"],
        text=True,
        check=True,
        capture_output=True,
        input="".join(json.dumps(x) + "\n" for _, x in inputs),
    ).stdout.splitlines()
    registry = FontBugs()
    records = []
    result = {}
    for (name, x), line in zip(inputs, lines, strict=True):
        source = FONT / f"{ord(name):x}.json"
        meta = read(
            source if source.exists() else Path("data/font-inputs") / source.name
        )
        native = Native(meta["path"], meta["font_sha256"], registry)
        for i, (seq, path, f) in enumerate(
            zip(x["seq"], x["paths"], json.loads(line), strict=True), 1
        ):
            if seq[0] != "横":
                continue
            key = f"{name}-{i}"
            if key in result:
                raise ValueError(f"duplicate replay {key}")
            a = inspect_edges(path, cap, meta, registry)
            a.update(ink=x["paths"], path=path)
            records.append(a)
            b = compare(a, native, i)
            b.update(key=key, path=path, raw=meta["path"])
            z = check(b, f, cap, True)
            z.update(
                f=f,
                n=len(b["edges"]),
                peak=max((max(g[2]) for g in b["gaps"]), default=0),
                over=len(b["overlap"]),
                drawing=b,
            )
            if z["peak"] >= TURN:
                start, end, angles = max(b["gaps"], key=lambda gap: max(gap[2]))
                chain = [start]
                for j, edge in enumerate(b["edges"]):
                    prev = b["edges"][j - 1][-1][1:3]
                    for c in edge:
                        if prev == chain[-1] and c[0] == "?" and chain[-1] != end:
                            chain.append(c[1:3])
                        prev = c[1:3]
                if chain[-1] == end and len(chain) == len(angles):
                    vertex = chain[angles.index(z["peak"])]
                    z["vertex"] = vertex
                    z["original"] = any(
                        point(seg.a) == vertex
                        for loop in paths(meta["path"])
                        for seg in loop
                    )
                    if start[1] == end[1]:
                        z["depth"] = round(abs(vertex[1] - start[1]), 4)
            result[key] = z
    with TemporaryDirectory() as d:
        dump(Path(d) / "0.json", records)
        bridges = measure_batch(
            (Path(d), 0, [(k, z["f"][0]) for k, z in result.items()])
        )
    for k, rows in bridges.items():
        for r in rows:
            limit = limits.get((k[0], r["form"], r["upper"]))
            ready = (
                limit is not None
                and all(r["native"])
                and r["bridge"]["straight"]
                and r["bridge"]["forward"]
            )
            r["limits"] = {"angle": limit}
            r["smooth"] = [a <= limit if ready else None for a in r["angles"]]
            if not ready and not r.get("fontBugRail"):
                result[k].setdefault("missing", []).append(
                    [
                        r["upper"],
                        r["neighbor"],
                        r["native"],
                        r["bridge"]["path"],
                        r["angles"],
                    ]
                )
            if ready:
                result[k].setdefault("angles", []).append(
                    [r["upper"], max(r["angles"]), limit]
                )
        result[k].update(bridge_info(rows))
    return result


def generate():
    idx = read(DEST / "index.json")
    data = read(OUT / "index.json")
    cap = idx["stats"]["upper"]
    batch = data["batch"]
    if (
        idx["snapshot"] != data["snapshot"]
        or data["turn"] != TURN
        or batch != idx["batch"]
    ):
        raise ValueError("inconsistent horizontal snapshots")
    bridges = read(DEST / "bridges.json")["rows"]
    limits = {
        (key[0], r["form"], r["upper"]): r["limits"]["angle"]
        for key, rows in bridges.items()
        for r in rows
        if "limits" in r
    }
    fresh = replays(cap, limits)
    digest = hashlib.sha256((DEST / "index.json").read_bytes())
    archive = {}
    for i, (key, g, _, n, _, _, peak, over, *_) in enumerate(data["items"]):
        if i % batch == 0:
            raw = (DEST / f"{i // batch}.json").read_bytes()
            digest.update(raw)
            original = json.loads(raw)
            records = read(OUT / f"{i // batch}.json")
        a, b = original[i % batch], records[i % batch]
        if (
            b["key"] != key
            or a["path"] != b["path"]
            or n != len(b["edges"])
            or key in archive
        ):
            raise ValueError(key)
        z = check(b, data["groups"][g], cap)
        z.update(bridge_info(bridges.get(key, [])))
        if a.get("compare"):
            q = a["compare"]["visible"]
            z["partial"] = [q["ok"], q["line"]]
        if key in fresh and b["raw"] != fresh[key]["drawing"]["raw"]:
            raise ValueError(f"font mismatch {key}")
        archive[key] = dict(i=i, g=g, n=n, peak=peak, over=over, **z)
    if digest.hexdigest() != data["sha"] or fresh.keys() - archive.keys():
        raise ValueError("horizontal inputs changed, regenerate A/B first")
    payload = {
        "snapshot": data["snapshot"],
        "batch": batch,
        "turn": TURN,
        "cap": cap,
        "join": idx["stats"]["joinTolerance"],
        "groups": data["groups"],
        "refs": list(map(common, data["groups"])),
        "archive": archive,
        "fresh": fresh,
        "updated": datetime.now().strftime("%Y-%m-%d %H:%M"),
    }
    for group in [fresh, archive]:
        print(
            len(group),
            Counter(
                k
                for z in group.values()
                for k in ("bridge", "unknown", "rails", "count", "over")
                if z.get(k)
            ),
            Counter(z["third"][0] for z in group.values() if "third" in z),
        )
    for k, z in fresh.items():
        if z.get("bridge") or z.get("rails") or z.get("count") or z["peak"] >= TURN:
            print(k, {i: v for i, v in z.items() if i != "drawing"})
    content = json.dumps(
        payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    ).replace("</", "<\\/")
    template = Path(__file__).with_suffix(".html").read_text()
    target = DEST.parent / "horizontal-check.html"
    tmp = target.with_suffix(".tmp")
    tmp.write_text(template.replace("__PAYLOAD__", content))
    tmp.replace(target)


if __name__ == "__main__":
    generate()
