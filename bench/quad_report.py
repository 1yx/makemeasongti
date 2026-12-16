"""Publish a self-contained review of the actual masks used by the two checks."""

import base64
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from generate import effective_verdict
from engine.quad_audit import references, comparison_masks, cv


def report(base, out):
    prev = json.loads(
        Path("data/candidates/gsc1_strict1000/evaluation.json").read_text()
    )["rows"]
    old = {
        r["char"] for r in prev if r["state"] != "ok" or r["pi"] in ("fail", "unsure")
    }
    chars = json.loads((base / "plan.json").read_text())["chars"]
    kai, fonts = references(chars)
    rows = []
    pictures = {}
    for k in chars:
        q = json.loads((base / f"detail/{k}-qa.json").read_text())
        v = effective_verdict(k, q)
        t = q["quad_checks"]
        g = json.loads((base / f"glyphs/{k}.json").read_text())
        m = t["measurements"]
        state = (
            "阻断"
            if v["blocking"]
            else "通过"
            if v["verdict"] == "machine_pass"
            else "复看"
        )
        rows.append(
            dict(
                k=k,
                state=state,
                old=k in old,
                added=state == "复看" and t["prior"] == "machine_pass",
                issues=t["issues"],
                shape=m.get("shape"),
                pairs=m.get("pairs", []),
            )
        )
        masks = comparison_masks(g["medians"], fonts[k]) if m.get("shape") else None
        pictures[k] = [
            g["medians"],
            kai.get(k, []),
            *[
                base64.b64encode(cv.imencode(".png", 255 * (1 - x))[1]).decode()
                for x in masks or []
            ],
        ]
    out.mkdir(exist_ok=True, parents=True)
    dump = lambda x: json.dumps(x, ensure_ascii=False, separators=(",", ":"))
    (out / "evaluation.json").write_text(dump(dict(rows=rows)))
    (out / "index.html").write_text(
        Path("bench/quad.html")
        .read_text()
        .replace("QUAD_ROWS", dump(rows))
        .replace("QUAD_PICS", dump(pictures))
    )


if __name__ == "__main__":
    report(Path(sys.argv[1]), Path(sys.argv[2]))
