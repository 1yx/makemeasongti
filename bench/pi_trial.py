"""Compare Pi decisions with held-out slots, after the visual review is complete."""

import html
import json
import random
import sys
from pathlib import Path


def sample(base):
    rows = json.loads((base / "evaluation.json").read_text())["rows"]
    tested = [r for r in rows if r["state"] == "ok" and "control" in r]
    bad = [r for r in tested if not r["strict"]]
    good = [r for r in tested if r["strict"] and r["min_iou"] > 0.985]
    cat = json.loads(Path("data/catalog.json").read_text())["characters"]

    def n(r):
        return cat[r["char"]]["count"]

    rng = random.Random(12)
    rng.shuffle(good)
    pairs = []
    for r in bad:
        x = min(good, key=lambda s: abs(n(s) - n(r)))
        pairs.extend([r, x])
        good.remove(x)
    rng.shuffle(pairs)
    return pairs


def report(base):
    directory = base / "pi-read"
    rows = []
    cards = []
    for r in sample(base):
        k = r["char"]
        rec = json.loads((directory / f"{k}.json").read_text())
        assert rec["binding"]["glyph"] == r["sha256"]
        flagged = [int(s) for s in rec["issues"]]
        slots = r["bad_slots"]
        rows.append(
            dict(
                char=k,
                reference_slots=slots,
                verdict=rec["verdict"],
                flagged=flagged,
                overlap=sorted(set(slots) & set(flagged)),
                issues=rec["issues"],
            )
        )
    summary = {
        group: {
            v: "".join(
                r["char"]
                for r in rows
                if bool(r["reference_slots"]) == bad and r["verdict"] == v
            )
            for v in ("fail", "unsure", "pass")
        }
        for group, bad in [("different", True), ("matched", False)]
    }
    summary["localized"] = "".join(r["char"] for r in rows if r["overlap"])
    summary["flagged_slots"] = sum(len(r["flagged"]) for r in rows)
    summary["different_slots"] = sum(len(r["reference_slots"]) for r in rows)
    summary["overlap_slots"] = sum(len(r["overlap"]) for r in rows)
    print(summary)
    (directory / "trial.json").write_text(
        json.dumps(dict(summary=summary, rows=rows), ensure_ascii=False, indent=2)
    )
    for r in sorted(rows, key=lambda x: (not x["reference_slots"], x["verdict"])):
        k = r["char"]
        notes = "".join(
            "<p>第 " + s + " 笔　" + html.escape(t) + "</p>"
            for s, t in r["issues"].items()
        )
        label = {"fail": "判错", "pass": "通过", "unsure": "不确定"}[r["verdict"]]
        slots = "、".join(map(str, r["reference_slots"])) or "无"
        cards.append(
            f'<details><summary><strong>{k}</strong>　Pi {label}　　与确认稿差异笔号　{slots}</summary>{notes}<a href="../index.html#{k}">逐笔播放</a><img loading="lazy" src="images/{k}.png"></details>'
        )
    (directory / "index.html").write_text(
        """<!doctype html><meta charset="utf-8"><title>Pi 视觉预审试验</title><style>body{background:#f5f5f1;max-width:1100px;margin:32px auto;color:#153d40;font:16px/1.6 system-ui}details{padding:12px 20px;background:white;border-radius:9px;margin:8px}summary{cursor:pointer}strong{font-size:23px}img{display:block;width:100%}a{color:#008371}</style><h1>Pi 视觉预审 · 30 字</h1><p>从机器通过字中抽取 15 个有差异的字和 15 个笔数相近的高重合字。确认稿含人工稿和已确认的自动稿，差异不等于人工定错。Pi 看图时没有收到对照标签。</p>"""
        + "".join(cards)
    )


if __name__ == "__main__":
    base = Path(sys.argv[1])
    if "--list" in sys.argv:
        print("".join(r["char"] for r in sample(base)))
    else:
        report(base)
