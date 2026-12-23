"""Compare split-stage results, with human versions used only as evaluation targets."""

import json
import sys
from collections import Counter
from pathlib import Path

from bench.stroke_summary import independent_pins
from bench.rejected_suite import CASES, assertions
from engine.admission import donor_holds, production_seeds, read, templates, vetoes
from engine.outlines import parse, shape


def run(root, k, held):
    f = root / "detail" / f"{k}.json"
    if not f.exists():
        return {
            "status": "执行失败",
            "paths": [],
            "checks": [],
            "first": False,
            "old": False,
            "trials": 0,
        }
    d = read(f)
    gate = d["outline_gate"]
    slots = {}
    provenance = {}
    for m in d["matches"]:
        assert m["char"] != k and m["char"] not in held
        for i, s in enumerate(m["slots"]):
            provenance[s] = m.get("template_source")
            slots[s] = m["char"] + str(m["source"] + i)
    checks = []
    for r in gate["checks"]:
        assert not any(c == k or (c in held and (c, i) not in independent_pins())
                       for c, i in r.get("references", []))
        checks.append(
            {
                "group": r["subclass"],
                "reason": r["reason"],
                "name": r["name"],
                "source": slots.get(r["stroke"]),
                "template_source": provenance.get(r["stroke"]),
                "proof": r.get("corner_check") or r.get("seam_check"),
            }
        )
    paths = d.get("review_outlines")
    if paths is None:
        raw = root / "raw" / f"{k}.json"
        paths = read(raw if raw.exists() else root / "glyphs" / f"{k}.json")["strokes"]
    assert len(paths) == len(checks)
    passed = gate["passed"]
    result = {
        "retrieval": gate.get("retrieval"),
        "rejected_layout": gate.get("rejected_layout",False),
        "status": "通过" if passed else "待复核",
        "paths": paths,
        "checks": checks,
        "first": not gate["initial"],
        "trials": len(gate["trials"]),
        "old": passed and not any(c["proof"] for c in checks),
    }
    if k in CASES:
        result["errors"] = assertions(k, result)[1]
    return result


def iou(a, b):
    if a == b:
        return 1
    p, q = (shape(parse(path)).buffer(0) for path in (a, b))
    return round(p.intersection(q).area / (p.union(q).area or 1), 6)


def evaluate(k, roots, held, human, pool):
    runs = [run(root, k, held) for root in roots]
    label, ref = "", []
    if k in human or k in pool:
        f, _, kind = human.get(k) or pool[k]
        label = (
            "人工"
            if k in human
            else {"quad": "四象限", "human": "历史自动"}[kind]
        )
        ref = read(f)["strokes"]
    a, b = runs
    if ref and any(r["paths"] and len(r["paths"]) != len(ref) for r in runs):
        label, ref = "", []
    delta = [iou(x, y) for x, y in zip(a["paths"], b["paths"])]
    info = {"k": k, "ref": label, "delta": min(delta, default=None)}
    for key, r in zip(("order", "component"), runs):
        if ref and r["paths"] and (k in human or any(c["proof"] for c in r["checks"])):
            r["iou"] = [iou(x, y) for x, y in zip(r["paths"], ref, strict=True)]
        proof = {
            str(i): c["proof"]["previous"]
            for i, c in enumerate(r["checks"], 1)
            if c["proof"]
        }
        bad = {str(i): c["reason"] for i, c in enumerate(r["checks"], 1) if c["reason"]}
        info[key] = {
            "status": r["status"],
            "first": r["first"],
            "old": r["old"],
            "trials": r["trials"],
            "errors": r.get("errors", []),
            "n": len(r["checks"]),
            "proof": proof,
            "bad": bad,
            "score": min(r.get("iou", []), default=None),
            "revived": {i: r["iou"][int(i) - 1] for i in proof if "iou" in r},
        }
    return info, {"k": k, "order": a, "component": b, "ref": ref, "delta": delta}


def report(order, component, out):
    data = Path("data")
    cs = [
        k
        for k, v in read(data / "catalog.json")["characters"].items()
        if v["tier"] == 1
    ]
    assert len(cs) == 3500
    held = donor_holds()
    pool = production_seeds(data, vetoes())
    held -= pool.keys()
    human = {
        k: row
        for k, row in templates(data, "").items()
        if row[2] == "human"
        and (
            row[0].parent.name != "reviewed"
            or read(data / "reviews" / f"{ord(k):x}.json")["decision"]
            == "reviewed_pass"
        )
    }
    dest = out / "cases"
    dest.mkdir(parents=True, exist_ok=True)
    positive = read(component / "positive.json")
    (out / "positive.json").write_text(
        json.dumps(positive, ensure_ascii=False, indent=2)
    )
    negative = read(component / "negative.json")
    (out / "negative.json").write_text(
        json.dumps(negative, ensure_ascii=False, indent=2)
    )
    for root in (order, component):
        failures = {
            line.split()[0]
            for f in root.glob("split-*.log")
            for line in f.read_text().splitlines()
            if line.endswith(" FAILED")
        }
        done = {f.stem for f in root.glob("detail/?.json")}
        if done | failures != set(cs) or done & failures:
            raise ValueError(f"unfinished or inconsistent batch: {root}")
    rows = []
    for k in cs:
        info, case = evaluate(k, [order, component], held, human, pool)
        rows.append(info)
        (dest / f"{k}.json").write_text(json.dumps(case, ensure_ascii=False))
    (out / "results.json").write_text(json.dumps(rows, ensure_ascii=False))
    (out / "index.html").write_text(Path(__file__).with_suffix(".html").read_text())
    for key in ("order", "component"):
        sub = [r[key] for r in rows]
        print(key, Counter(s["status"] for s in sub))
        print(
            "first,old,strokes,blocked,extra,trials",
            *[
                sum(v)
                for v in zip(
                    *[
                        (
                            s["first"],
                            s["old"],
                            s["n"],
                            len(s["bad"]),
                            len(s["proof"]),
                            s["trials"],
                        )
                        for s in sub
                    ]
                )
            ],
        )
        print(
            "reasons",
            Counter(v for s in sub for v in s["bad"].values()).most_common(10),
        )
        print("proof", Counter(v for s in sub for v in s["proof"].values()))
        print(
            "regressions",
            [
                (r["k"], r[key]["status"], r[key]["errors"])
                for r in rows
                if r["k"] in CASES and (r[key]["errors"] or r[key]["status"] != "通过")
            ],
        )
        for only in (False, True):
            group = [
                r[key]
                for r in rows
                if r["ref"] == "人工" and (not only or r[key]["status"] == "通过")
            ]
            print(
                "human",
                only,
                len(group),
                *[
                    sum((s["score"] or 0) >= limit for s in group)
                    for limit in (0.95, 0.99)
                ],
            )
        print(
            "low",
            [
                (r["k"] + i, x)
                for r in rows
                for i, x in r[key]["revived"].items()
                if x < 0.95
            ],
        )
    print(
        "pair", Counter((r["order"]["status"], r["component"]["status"]) for r in rows)
    )
    print(
        "both",
        Counter(
            (r["delta"] >= 0.95, r["delta"] >= 0.99)
            for r in rows
            if r["order"]["status"] == r["component"]["status"] == "通过"
        ),
    )


if __name__ == "__main__":
    report(*map(Path, sys.argv[1:]))
