"""Compare baseline and P0 against the same order-only control. Run with python -m."""
import argparse
import json
import shutil
import subprocess
import sys
from collections import Counter
from pathlib import Path

from bench.order_report import evaluate, production_seeds, templates, vetoes, donor_holds, read
from bench.rejected_report import DATA, rejected_paths
from bench.rejected_suite import CASES


def write(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))


def control(root, used):
    # If P0 was unavailable or rejected, project() already ran the full
    # order-only pipeline. Repeat only the glyphs for which P0 succeeded.
    target = root / "order"
    missing = "".join(k for k in used if not (target / "detail" / f"{k}.json").exists())
    if missing:
        batch = root / "control"
        subprocess.run([sys.executable, "bench/order_control.py", str(root / "banks"),
                        str(batch), "--subset", missing, "-j", "7"], check=True)
        for sub in ("detail", "glyphs"):
            shutil.copytree(batch / sub, target / sub, dirs_exist_ok=True)


def routes(root, chars):
    picked = {}
    for k in chars:
        gate = read(root / "strict" / "detail" / f"{k}.json")["outline_gate"]
        entry = gate["retrieval_trials"][0]
        if gate["retrieval"] == "p0":
            assert gate["passed"] and entry["mode"] == "p0"
            picked[k] = [i for group in entry["slots"] for i in group]
        elif entry["mode"] == "p0":
            picked[k] = []
    return picked


def queues(old, dest, lookup, extras, negative):
    # Freeze membership independently of either experiment's score.
    groups = read(old / "priority.json")["queues"]
    groups[3] = [[k, t] for k, t in groups[3] if t in CASES.get(k, ())]
    def passed(k, key="order"):
        return lookup[k][key]["status"] == "通过"

    counts = [
        sum(passed(k) for k in groups[0]),
        sum(passed(k) and passed(k, "component") and lookup[k]["delta"] >= .95
            for k in groups[1]),
        sum(passed(k) and (lookup[k]["order"]["score"] or 0) >= .95 for k in groups[2]),
        sum(bool(negative[k]["after"][t-1]) for k, t in groups[3]),
    ]
    pending = read(DATA / "dimension-reviews/dim3.json")["rejected"]
    records = read(DATA / "rejected/index.json")
    atlas = json.loads((DATA / "candidates/stroke_atlas/atlas.js").read_text().split("=",1)[1][:-1])
    samples, changed = {}, {}
    from bench.order_report import iou
    for k, _ in groups[3]:
        if k in samples:
            continue
        samples[k] = rejected_paths(k, records.get(k), atlas, pending)
        case = extras.get(k) or read(dest / "cases" / f"{k}.json")
        changed[k] = [i for i, (a, b) in enumerate(zip(samples[k], case["order"]["paths"], strict=True), 1)
                      if iou(a, b) < .999999]
    write(dest / "priority.json", dict(queues=groups, counts=counts, samples=samples,
                                       changed=changed, outside=extras))
    print("queues", counts, list(map(len, groups)))


def timing(root, name, chars):
    elapsed = {}
    for log in (root / name).glob("split-*.log"):
        for line in log.read_text().splitlines():
            if line.startswith("seconds "):
                _, k, seconds, _ = line.split()
                elapsed[k] = float(seconds)
    assert set(elapsed) == set(chars)
    return elapsed


def main(root, old):
    chars = [k for k, d in read(DATA / "catalog.json")["characters"].items() if d["tier"] == 1]
    assert len(chars) == 3500
    dest = root / "report"
    (dest / "cases").mkdir(exist_ok=True, parents=True)
    picked = routes(root, chars)
    print("P0", len(picked), sum(map(bool, picked.values())), flush=True)
    control(root, [k for k in chars if picked.get(k)])
    base, strict = root / "baseline", root / "strict"
    times = [timing(root, name, chars) for name in ("baseline", "strict")]
    positive, negative = [read(root / "banks" / f"{name}.json") for name in ("positive", "negative")]
    held, pool = donor_holds(), production_seeds(DATA, vetoes())
    held -= pool.keys()
    approved = templates(DATA, "")
    args = held, {k: approved[k] for k in positive}, pool
    lookup = {}
    for k in chars:
        order = root / "order" if picked.get(k) else strict
        info, case = evaluate(k, [order, strict], *args)
        ab, comparison = evaluate(k, [base, strict], *args)
        assert all(run["paths"] for run in (case["order"], case["component"], comparison["order"])), k
        info.update(baseline=ab["order"], abDelta=ab["delta"], seconds=[round(t[k], 4) for t in times])
        case.update(baseline=comparison["order"], abDelta=comparison["delta"])
        for row in (info, case):
            row["component"]["direct"] = picked.get(k)
        lookup[k] = info
        write(dest / "cases" / f"{k}.json", case)
    extras = {}
    for k in read(old / "priority.json")["outside"]:
        _, extras[k] = evaluate(k, [root / "ext_order", root / "ext_strict"], *args)
    queues(old, dest, lookup, extras, negative)
    write(dest / "results.json", list(lookup.values()))
    write(dest / "positive.json", positive)
    write(dest / "negative.json", negative)
    for src, dst in (("order_report", "index"), ("priority", "priority"), ("p0_review", "p0_review")):
        shutil.copyfile(Path(__file__).with_name(src + ".html"), dest / (dst + ".html"))
    print("before/after", Counter((r["baseline"]["status"],r["component"]["status"]) for r in lookup.values()))
    print("worker seconds", [round(sum(t.values()), 1) for t in times])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("--old", type=Path, default=Path("build/order_validation"))
    args = parser.parse_args()
    main(args.root, args.old)
