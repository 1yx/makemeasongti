"""Refresh only the four fixed queues, preserving the previous results."""

import json
import sys
from pathlib import Path
from shutil import copyfile

from bench.rejected_suite import CASES
from bench.order_report import (
    donor_holds,
    evaluate,
    iou,
    production_seeds,
    read,
    templates,
    vetoes,
)
from bench.rejected_report import DATA, rejected_paths


def publish(root, baseline, order, component, replay, *extra):
    before = root / "before_priority"
    before.mkdir(exist_ok=True)
    for name in ["results.json", "negative.json", "positive.json", "index.html"]:
        if not (before / name).exists():
            copyfile(root / name, before / name)
    rows = read(before / "results.json")
    original = read(baseline)
    old = read(before / "negative.json")
    neg = read(replay / "negative.json")

    def passed(r):
        return r["status"] == "通过"

    queues = [
        [r["k"] for r in original if not passed(r["order"]) and passed(r["component"])],
        [
            r["k"]
            for r in original
            if passed(r["order"]) and passed(r["component"]) and r["delta"] < 0.95
        ],
        [
            r["k"]
            for r in original
            if not passed(r["order"])
            and r["ref"] == "人工"
            and (r["order"]["score"] or 0) >= 0.95
        ],
        [(k, t) for k, r in old.items() for t in r["focus"]
         if t in CASES.get(k, ()) and not r["after"][t - 1]],
    ]
    targets = set().union(*queues[:3], (k for k, t in queues[3]))
    pool = production_seeds(DATA, vetoes())
    approved = templates(DATA, "")
    human = {k: approved[k] for k in read(replay / "positive.json")}
    held = donor_holds() - pool.keys()
    updates = {}
    for r in rows:
        k = r["k"]
        if k not in targets:
            continue
        info, case = evaluate(k, [order, component], held, human, pool)
        if not all(case[m]["paths"] for m in ("order", "component")):
            raise ValueError(k)
        r.update(info)
        updates[k] = case
    lookup = {r["k"]: r for r in rows}
    first, second, third, last = queues
    counts = [
        sum(passed(lookup[k]["order"]) for k in first),
        sum(
            lookup[k]["delta"] >= 0.95
            and all(passed(lookup[k][m]) for m in ("order", "component"))
            for k in second
        ),
        sum(
            passed(lookup[k]["order"]) and lookup[k]["order"]["score"] >= 0.95
            for k in third
        ),
        sum(bool(neg[k]["after"][t - 1]) for k, t in last),
    ]
    print("updated", len(updates), "counts", counts, "sizes", list(map(len, queues)))
    pending = read(DATA / "dimension-reviews/dim3.json")["rejected"]
    records = read(DATA / "rejected/index.json")
    atlas = json.loads(
        (DATA / "candidates/stroke_atlas/atlas.js").read_text().split("=", 1)[1][:-1]
    )
    samples = {}
    for k, t in last:
        if k not in samples:
            samples[k] = rejected_paths(k, records.get(k), atlas, pending)
    outside = {}
    if extra:
        if len(extra) != 2:
            raise ValueError("补充队列需要笔顺组和部件组两份结果")
        for k in sorted(targets - updates.keys()):
            _, case = evaluate(k, list(extra), held, human, pool)
            if not all(case[m]["paths"] for m in ("order", "component")):
                raise ValueError(k)
            outside[k] = case
    all_cases = updates | outside
    changed = {
        k: [
            i
            for i, (u, v) in enumerate(
                zip(samples[k], all_cases[k]["order"]["paths"], strict=True), 1
            )
            if iou(u, v) < 0.999999
        ]
        for k in samples
        if k in all_cases
    }
    for k, case in updates.items():
        f = root / "cases" / f"{k}.json"
        if not (before / f.name).exists():
            copyfile(f, before / f.name)
        f.write_text(json.dumps(case, ensure_ascii=False))
    for name in ["negative.json", "positive.json"]:
        copyfile(replay / name, root / name)
    (root / "results.json").write_text(json.dumps(rows, ensure_ascii=False))
    (root / "priority.json").write_text(
        json.dumps(
            {
                "queues": queues,
                "counts": counts,
                "samples": samples,
                "changed": changed,
                "outside": outside,
            },
            ensure_ascii=False,
        )
    )
    copyfile(Path(__file__).with_name("priority.html"), root / "priority.html")
    intro = f'<p><a href="priority.html#P0">查看 P0–P3 固定回归队列</a>　<a href="wood.html#植-3">木字旁接缝</a>　本轮重跑 {len(updates)} 字，其余沿用上轮结果。</p>'
    (root / "index.html").write_text(
        Path(__file__)
        .with_name("order_report.html")
        .read_text()
        .replace("<section><div style=", intro + "<section><div style=")
    )


if __name__ == "__main__":
    publish(*map(Path, sys.argv[1:]))
