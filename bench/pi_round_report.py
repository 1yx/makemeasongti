"""Post-hoc scoring only. Never provide reference scores or machine flags to Pi."""

import argparse
import hashlib
import json
import sys
from collections import Counter
from pathlib import Path

from compare import mask, measure, read

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from generate import effective_verdict
from pi_review import binding, references, validate, write


def metrics(rows):
    graded = [x for x in rows if x["score"] is not None]
    bad = [x for x in graded if x["bad"]]
    good = [x for x in graded if not x["bad"]]
    flagged = lambda x: bool(x["issues"])

    def keys(group, f):
        return "".join(x["char"] for x in group if f(x))

    return dict(
        total=len(rows),
        machine=Counter(x["state"] for x in rows),
        ai=Counter(x["verdict"] for x in rows),
        strokes=Counter(v for x in rows for v in x["verdicts"]),
        cross={
            s: Counter(x["verdict"] for x in rows if x["state"] == s)
            for s in ["ok", "warn", "bad"]
        },
        graded=len(graded),
        different=len(bad),
        matched=len(good),
        flagged_different=keys(bad, flagged),
        localized=keys(bad, lambda x: x["hit"]),
        wrong_localized=keys(
            bad, lambda x: any(x["verdicts"][i - 1] == "wrong" for i in x["hit"])
        ),
        missed=keys(bad, lambda x: not flagged(x)),
        flagged_matched=keys(good, flagged),
        wrong_matched=keys(good, lambda x: x["verdict"] == "fail"),
        slots_different=sum(len(x["bad"]) for x in bad),
        slots_hit=sum(len(x["hit"]) for x in bad),
        slots_flagged=sum(len(x["issues"]) for x in graded),
        machine_missed=keys(bad, lambda x: x["state"] == "ok"),
        jointly_missed=keys(bad, lambda x: x["state"] == "ok" and not flagged(x)),
        machine_held_matched=keys(good, lambda x: x["state"] != "ok"),
        jointly_held_matched=keys(good, lambda x: x["state"] != "ok" or flagged(x)),
    )


def report(base, partial=False):
    root = base / "pi-kaishu"
    chars = read(base / "done.json")["batch"]
    refs = references(chars)
    rows = []
    for k in chars:
        file = root / f"{k}.json"
        if partial and not file.exists():
            continue
        ai = read(file)
        b = ai["binding"]
        assert b == binding(base, k, b["model"], refs, evaluate_all=True)
        for prefix, suffix in [("", ""), ("reference_", "-楷")]:
            img = root / "images" / f"{k}{suffix}.png"
            assert ai[prefix + "read"] == dict(
                tool="read", file=img.name, image_received=True
            )
            assert ai[prefix + "image"] == hashlib.sha256(img.read_bytes()).hexdigest()
        checked = validate(ai, len(b["names"]))
        assert checked["verdict"] == ai["verdict"]
        q = read(base / "detail" / f"{k}-qa.json")
        machine = effective_verdict(k, q)
        state = (
            "bad"
            if machine["blocking"]
            else "ok"
            if machine["verdict"] == "machine_pass"
            else "warn"
        )
        source = Path(f"data/reviews/{ord(k):x}.json")
        label = read(source) if source.exists() else {}
        ref = Path("data/reviewed") / f"{k}.json"
        score = None
        bad = []
        cohort = "unconfirmed"
        if label.get("confirmed") and ref.exists():
            cohort = label["decision"]
            truth = read(ref)
            score = measure(
                read(base / "glyphs" / f"{k}.json"),
                truth,
                [mask(s) for s in truth["strokes"]],
            )
            bad = [
                i
                for i, (area, direction) in enumerate(
                    zip(score["iou"], score["direction"]), 1
                )
                if area < 0.90 or not direction
            ]
        rows.append(
            dict(
                char=k,
                state=state,
                reason=machine["reasons"],
                suspect=machine["suspect_strokes"],
                names=b["names"],
                cohort=cohort,
                score=score,
                bad=bad,
                hit=sorted(set(bad) & set(map(int, ai["issues"]))),
                **checked,
            )
        )
    if not partial:
        assert len(rows) == len(chars)
        assert read(root / "batch.json")["chars"] == chars
    summary = dict(
        all=metrics(rows),
        passed=metrics([r for r in rows if r["state"] == "ok"]),
        manual=metrics([r for r in rows if r["cohort"] == "reviewed_pass"]),
        auto=metrics([r for r in rows if r["cohort"] == "automatic_pass"]),
    )
    result = dict(summary=summary, rows=rows)
    write(root / "evaluation.json", result)
    if not partial:
        dest = Path("reports") / f"{base.parent.name}-{base.name}-pi.json"
        write(dest, result)
    html = (
        Path("bench/pi_round.html")
        .read_text()
        .replace(
            "DATA_HERE", json.dumps(result, ensure_ascii=False).replace("<", "\\u003c")
        )
    )
    (root / "index.html").write_text(html)
    print(json.dumps(summary["all"], ensure_ascii=False))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("round", type=Path)
    p.add_argument("--partial", action="store_true")
    a = p.parse_args()
    report(a.round, a.partial)
