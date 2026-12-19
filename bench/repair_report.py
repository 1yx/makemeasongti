"""Build a read-only stroke comparison from a frozen P0 review and split batches.
Run python -m bench.repair_report REPORT WORK BATCH ... (later batches win).
"""

import json
import sys
from collections import Counter
from pathlib import Path

from shapely.ops import unary_union

from bench.order_report import run
from engine.outlines import parse, shape


def primary_issue(reasons):
    """Count a blocked character once, before inspecting individual stroke flags."""
    if not reasons:
        return ""
    for title, flags in (
        (
            "缺笔、断裂或重复",
            {"空笔、断裂或孔洞", "笔画区域重复", "交叉区存在多重归属"},
        ),
        ("接触与接缝", {"非贯穿接触端重叠", "共用切分桥折返", "接触端未沿笔缘收齐"}),
        ("笔段与覆盖定位", {"笔段或覆盖区无法可靠定位"}),
        ("轮廓差异", {"整体差异", "局部差异"}),
    ):
        if flags.intersection(reasons):
            return title
    return "其他几何与样本问题"


def report(root, work, *batches):
    pending = (work / "pending").read_text().strip()
    passed = (work / "passed").read_text().strip()
    assert len(pending) == 412 and len(set(pending + passed)) == 3500
    reviews = json.loads((work / "decisions.json").read_text())["reviews"]
    dest = root / "repair412"
    dest.mkdir(exist_ok=True)
    items = []
    counts = Counter()
    for k in pending + passed:
        batch = next(
            x for x in reversed(batches) if (work / x / "detail" / f"{k}.json").exists()
        )
        d = json.loads((work / batch / "detail" / f"{k}.json").read_text())
        gate = d["outline_gate"]
        ok = gate["passed"]
        counts["passed" if ok else "blocked"] += 1
        if k in passed and ok:
            continue
        new = run(work / batch, k, set())
        old = json.loads((root / "cases" / f"{k}.json").read_text())["component"]
        assert len(old["paths"]) == len(new["paths"])
        changes = []
        failed = []
        notes = []
        labels = []

        def poly(p):
            return shape(parse(p))

        for i, (a, b, r) in enumerate(
            zip(old["paths"], new["paths"], gate["checks"], strict=True), 1
        ):
            if a != b and poly(a).symmetric_difference(poly(b)).area > 0.001:
                changes.append(i)
            if r["reason"]:
                failed.append(i)
            note = next(
                (
                    r[t]["previous"]
                    for t in (
                        "seat_check",
                        "rail_check",
                        "native_check",
                        "peer_check",
                        "corner_check",
                        "seam_check",
                    )
                    if t in r and isinstance(r[t], dict) and "previous" in r[t]
                ),
                r.get("analog_check", ""),
            )
            proof = r.get("peer_check", {})
            for field, title in (
                ("peers", "同笔名同基本形态比对"),
                ("landmarks", "同五维转角比对"),
            ):
                if proof.get(field):
                    examples = "、".join(
                        f"{ch}{slot}" for ch, (slot, _) in proof[field].items()
                    )
                    note += f" · {title} {examples}"
            for key, title in (
                ("parallel_repetitions", "同排重复笔画"),
                ("parallel_stems", "本字竖身宽度对照"),
            ):
                if proof.get(key):
                    note += f" · {title} 第" + "、".join(map(str, proof[key])) + "笔"
            notes.append(note)
            decision = reviews.get(f"{k}-{i}")
            labels.append(
                ""
                if decision is None
                else "人工通过"
                if decision["approved"]
                else "人工驳回"
            )
            if decision:
                counts[(labels[-1], i in changes, ok)] += 1
        if ok:
            parts = list(map(poly, new["paths"]))
            ink = poly(
                json.loads(Path(f"data/font-inputs/{ord(k):x}.json").read_text())[
                    "path"
                ]
            )
            assert all(
                p.is_valid and p.geom_type == "Polygon" and not p.interiors
                for p in parts
            ), k
            assert unary_union(parts).symmetric_difference(ink).area < 0.001, k
        group = (
            "新增待复核"
            if k in passed
            else ("切分变化后通过" if changes else "轮廓不变复核通过")
            if ok
            else "仍待复核"
        )
        counts[group] += 1
        reasons = list(
            dict.fromkeys(r["reason"] for r in gate["checks"] if r["reason"])
        )
        if gate.get("rejected_layout"):
            reasons.append("原驳回轮廓")
        original = [i for i, r in enumerate(old["checks"], 1) if r["reason"]]
        start = next(
            iter(
                failed or [i for i in original if i in changes] or original or changes
            ),
            0,
        )
        items.append(
            {
                "k": k,
                "group": group,
                "reasons": reasons,
                "start": start,
                "issue": primary_issue(reasons),
            }
        )
        rules = list(dict.fromkeys(r["rule"] for r in d["changes"] if r.get("rule")))
        (dest / f"{k}.json").write_text(
            json.dumps(
                {
                    "old": old,
                    "new": new,
                    "changes": changes,
                    "failed": failed,
                    "notes": notes,
                    "labels": labels,
                    "rules": rules,
                },
                ensure_ascii=False,
            )
        )
    print(counts)
    (dest / "index.json").write_text(json.dumps(items, ensure_ascii=False))
    (root / "repair412.html").write_text(
        Path(__file__).with_name("repair_report.html").read_text()
    )


if __name__ == "__main__":
    report(Path(sys.argv[1]), Path(sys.argv[2]), *sys.argv[3:])
