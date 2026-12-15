"""Score frozen outputs only. Generation never imports this file."""

import hashlib
import json
import math
import re
from pathlib import Path

import cv2 as cv
import numpy as np

cv.setNumThreads(1)
read = lambda p: json.loads(Path(p).read_text())


def mask(path):
    im = np.zeros((512, 512), np.uint8)
    loops = []
    for s in re.findall("M[^M]*", path):
        pts = []
        for cmd, args in re.findall("([MLQC])([^MLQCZ]+)", s):
            v = np.fromstring(args.strip(), sep=" ").reshape(-1, 2)
            if cmd in "ML":
                pts.extend(v)
            else:
                a = pts[-1]
                t = np.arange(1, 25)[:, None] / 24
                u = 1 - t
                pts.extend(
                    u * u * a + 2 * u * t * v[0] + t * t * v[1]
                    if cmd == "Q"
                    else u**3 * a
                    + 3 * u * u * t * v[0]
                    + 3 * u * t * t * v[1]
                    + t**3 * v[2]
                )
        if len(pts) > 2:
            loops.append(np.rint((np.array(pts) + [0, 110]) * 8).astype(np.int32))
    cv.fillPoly(im, loops, 1, shift=4)
    return im


def measure(g, ref, masks):
    n = len(masks)
    if not g or len(g.get("strokes", [])) != n or len(g.get("medians", [])) != n:
        return dict(complete=False, iou=[0] * n, direction=[False] * n, strict=False)
    scores = []
    directions = []
    for path, line, r, truth in zip(g["strokes"], g["medians"], masks, ref["medians"]):
        p = mask(path)
        scores.append(round(cv.countNonZero(p & r) / max(1, cv.countNonZero(p | r)), 5))

        def cost(t):
            return math.dist(line[0], t[0]) + math.dist(line[-1], t[-1])

        directions.append(
            bool(line and len(line) > 1 and cost(truth) < cost(truth[::-1]))
        )
    return dict(
        complete=True,
        iou=scores,
        direction=directions,
        strict=min(scores) >= 0.90 and all(directions),
    )


def aggregate(rows, engine):
    cases = [r[engine] for r in rows]
    iou = [v for a in cases for v in a["iou"]]
    directions = [v for a in cases for v in a["direction"]]
    return dict(
        characters=len(rows),
        strokes=len(iou),
        complete=sum(a["complete"] for a in cases),
        strict=sum(a["strict"] for a in cases),
        iou=round(float(np.mean(iou)), 5),
        above90=sum(v >= 0.90 for v in iou),
        correct_direction=sum(directions),
    )


def report():
    models = read("data/catalog.json")["models"]
    chars = Path("fixtures/blind.txt").read_text().strip()
    assert len(set(chars)) == len(chars) == 500
    rejected = read("data/rejected/index.json")
    confirmed = read("data/confirmed/index.json")
    rows = []
    for k in chars:
        review = read(f"data/reviews/{ord(k):x}.json")
        assert review["decision"] == "reviewed_pass" and review["confirmed"]
        ref = read(f"data/reviewed/{k}.json")
        masks = [mask(s) for s in ref["strokes"]]
        old = read(f"build/old/{k}.json").get("glyph")
        new = None
        status = "failed"
        if Path(f"build/blind/detail/{k}-qa.json").exists():
            d = read(f"build/blind/detail/{k}.json")
            assert not any(m["char"] in chars for m in d["matches"])
            new = read(f"build/blind/glyphs/{k}.json")
            status = read(f"build/blind/detail/{k}-qa.json")["verdict"]["verdict"]
        digest = (
            hashlib.sha256(
                Path(f"build/blind/glyphs/{k}.json").read_bytes()
            ).hexdigest()
            if new
            else None
        )
        rows.append(
            dict(
                char=k,
                layout=models[k]["glyph"].get("operator", "独"),
                status=status,
                confirmed=k in confirmed and digest == confirmed[k]["glyph_sha256"],
                rejected=k in rejected and digest == rejected[k]["glyph_sha256"],
                old=measure(old, ref, masks),
                new=measure(new, ref, masks),
            )
        )

    def stats(cases):
        return {e: aggregate(cases, e) for e in ("old", "new")}

    total = stats(rows)
    passed = [r for r in rows if r["status"] == "machine_pass"]
    summary = dict(
        total=total,
        byLayout={
            op: stats([r for r in rows if r["layout"] == op])
            for op in sorted(set(r["layout"] for r in rows))
        },
        oldOnly="".join(
            r["char"] for r in rows if r["old"]["strict"] and not r["new"]["strict"]
        ),
        newOnly="".join(
            r["char"] for r in rows if r["new"]["strict"] and not r["old"]["strict"]
        ),
        accepted=len(passed),
        acceptedBelowThreshold="".join(
            r["char"] for r in passed if not r["new"]["strict"]
        ),
    )
    resolved = {r["char"] for r in rows if r["confirmed"]}
    summary["confirmedV2"] = "".join(k for k in chars if k in resolved)
    summary["needsRepair"] = "".join(r["char"] for r in rows if r["rejected"])
    resolved.update(summary["needsRepair"])
    summary["pendingMachinePass"] = "".join(
        k for k in summary["acceptedBelowThreshold"] if k not in resolved
    )
    summary["pendingUnion"] = "".join(
        dict.fromkeys(
            k
            for k in summary["oldOnly"] + summary["pendingMachinePass"]
            if k not in resolved
        )
    )
    # Non-regression on all metrics, including complete output count, before cutover.
    summary["promote"] = all(
        total["new"][m] >= total["old"][m]
        for m in ("complete", "strict", "iou", "correct_direction", "above90")
    )
    Path("reports").mkdir(exist_ok=True)
    Path("reports/per-stroke.jsonl").write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows)
    )
    summary["paired"] = stats(
        [r for r in rows if r["old"]["complete"] and r["new"]["complete"]]
    )
    Path("reports/comparison.json").write_text(
        json.dumps(summary, ensure_ascii=False, indent=2)
    )
    for r in rows:
        k = r["char"]
        r["raw"] = read(f"data/font-inputs/{ord(k):x}.json")["path"]
        r["glyphs"] = [
            read(f"build/old/{k}.json").get("glyph"),
            read(f"data/reviewed/{k}.json"),
            read(f"build/blind/glyphs/{k}.json") if r["status"] != "failed" else None,
        ]
    Path("build/compare.html").write_text(
        Path("bench/view.html")
        .read_text()
        .replace(
            "ROWS_HERE", json.dumps(rows, ensure_ascii=False, separators=(",", ":"))
        )
    )
    print(total, summary["promote"], summary["paired"])


if __name__ == "__main__":
    report()
