"""Score outputs after generation only. No comparison result enters the donor pool."""

import argparse
import hashlib
import json
from collections import Counter
from pathlib import Path

from compare import mask, measure
from gsc_control import cohort

from generate import effective_verdict
from recursive import read, save


def inspect(base, k, ref, masks):
    file = base / "detail" / f"{k}-qa.json"
    if not file.exists():
        return dict(state="failed", strict=False, blocks=["failed"])
    g = read(base / "glyphs" / f"{k}.json")
    qa = read(file)
    v = effective_verdict(k, qa)
    state = (
        "bad" if v["blocking"] else "ok" if v["verdict"] == "machine_pass" else "warn"
    )
    result = dict(
        state=state,
        blocks=v["blocking"],
        suspect=v["suspect_strokes"],
        node=max(qa["node"]["missing_px"], qa["node"]["overflow_px"]),
    )
    if ref:
        s = measure(g, ref, masks)
        result.update(
            strict=s["strict"],
            min_iou=min(s["iou"]),
            bad_slots=[
                i
                for i, (a, b) in enumerate(zip(s["iou"], s["direction"]), 1)
                if a < 0.90 or not b
            ],
            reversed=[i for i, x in enumerate(s["direction"], 1) if not x],
        )
    return result


def counts(rows):
    n = len(rows)
    c = Counter(r["state"] for r in rows)
    return dict(
        n=n,
        passed=c["ok"],
        warn=c["warn"],
        blocked=c["bad"],
        failed=c["failed"],
        compared=sum("strict" in r for r in rows),
        strict=sum(r.get("strict", False) for r in rows),
        passed_strict=sum(r["state"] == "ok" and r.get("strict", False) for r in rows),
        below=sum(r["state"] == "ok" and r.get("strict") is False for r in rows),
        node=sum(r.get("node", 0) > 3 for r in rows),
    )


def paired(rows):
    return dict(
        recursive=counts(rows),
        control=counts([r["control"] for r in rows]),
        **{
            label: "".join(
                r["char"] for r in rows if cond(r) and not cond(r["control"])
            )
            for label, cond in [
                ("gains", lambda r: r["strict"]),
                ("pass_gains", lambda r: r["state"] == "ok"),
            ]
        },
        **{
            label: "".join(
                r["char"] for r in rows if cond(r["control"]) and not cond(r)
            )
            for label, cond in [
                ("losses", lambda r: r["strict"]),
                ("pass_losses", lambda r: r["state"] == "ok"),
            ]
        },
        missed="".join(
            r["char"] for r in rows if r["state"] == "ok" and not r["strict"]
        ),
    )


def report(base, partial=False):
    plan = read(base / "plan.json")
    cs = plan["chars"]
    seen = set(
        "".join(Path(f"fixtures/{f}.txt").read_text() for f in ("blind", "water"))
    )
    line = read(base / "lineage.json")
    pool = read(base / "pool.json")
    control = base / "control"
    eligible = cohort(cs)
    ready = (control / "summary.json").exists()
    if not partial:
        assert (
            ready
            and len(cs) == len(line) == 3500
            and read(control / "plan.json") == dict(chars=eligible, excluded=cs)
        )
    catalog = read(Path("data/catalog.json"))["characters"]
    assert cs == "".join(k for k, v in catalog.items() if v["tier"] == 1)
    for rnd in {item["round"] for item in line.values()}:
        assert read(base / f"pool{rnd:02d}.json") == {
            k: l for k, l in pool.items() if l["round"] < rnd
        }
    rows = []
    for i, k in enumerate(cs):
        if k not in line:
            continue
        l = line[k]
        assert l["round"] == i // plan["width"] + 1
        ref = read(Path("data/reviewed") / f"{k}.json") if k in eligible else None
        masks = [mask(s) for s in ref["strokes"]] if ref else []
        row = dict(char=k, seen=k in seen, **l, **inspect(base, k, ref, masks))
        if row["state"] != "failed":
            d = read(base / "detail" / f"{k}.json")
            assert (
                hashlib.sha256((base / "glyphs" / f"{k}.json").read_bytes()).hexdigest()
                == l["sha256"]
            )
            assert (k in pool) == (
                row["state"] == "ok"
                and (not plan.get("pi_review") or bool(l.get("allowed_slots")))
            )
            if k in pool:
                assert pool[k] == l
            assert (
                sorted({m["char"] for m in d["matches"] if m["char"] in cs})
                == l["parents"]
            )
            assert all(pool[x]["round"] < l["round"] for x in l["parents"])
            assert l["depth"] == 1 + max(
                (pool[x]["depth"] for x in l["parents"]), default=0
            )
            row["parts"] = [
                dict(char=m["char"], slots=m["slots"], start=m["source"])
                for m in d["matches"]
                if m["char"] in cs
            ]
        if ref:
            row["review"] = read(Path(f"data/reviews/{ord(k):x}.json"))["decision"]
            if ready:
                row["control"] = inspect(control, k, ref, masks)
                if row["control"]["state"] != "failed":
                    assert all(
                        m["char"] not in cs
                        for m in read(control / "detail" / f"{k}.json")["matches"]
                    )
                if l["round"] == 1:
                    assert row["control"] == {x: row[x] for x in row["control"]}, k
        rows.append(row)
    test = [r for r in rows if "control" in r]
    reused = [r for r in rows if r["parents"]]
    groups = {
        str(i): dict(
            **counts([r for r in rows if r["round"] == i]),
            reuse=sum(r["round"] == i for r in reused),
        )
        for i in sorted(set(r["round"] for r in rows))
    }
    summary = dict(
        all=counts(rows),
        fresh=counts([r for r in rows if not r["seen"]]),
        reuse=counts(reused),
        multi=sum(any(len(x["slots"]) > 1 for x in r["parts"]) for r in reused),
        depth=Counter(r.get("depth", 0) for r in rows),
        reasons=Counter(b for r in rows for b in r["blocks"]),
        rounds=groups,
        confirmed=paired(test),
        manual=paired([r for r in test if r["review"] == "reviewed_pass"]),
        automatic=paired([r for r in test if r["review"] == "automatic_pass"]),
        without_discussed=paired([r for r in test if r["char"] not in "从即逐"]),
        later=paired([r for r in test if r["round"] > 1]),
        reused_confirmed=paired([r for r in test if r["parents"]]),
    )
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    save(base / "evaluation.json", dict(summary=summary, rows=rows))
    return summary, rows


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("run", type=Path)
    parser.add_argument("--partial", action="store_true")
    args = parser.parse_args()
    report(args.run, args.partial)
