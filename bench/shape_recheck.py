"""Score the flagged blind subset after regenerating with the full blind holdout."""

from compare import measure, read, mask
from pathlib import Path
import json, sys
from collections import Counter

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from generate import generate, retry, package

out = Path("build/guardblind")
chars = "".join(
    r["char"] for r in read("reports/shape-guard.json")["ownership500"]["findings"]
)
if "--run" in sys.argv:
    excluded = Path("fixtures/blind.txt").read_text().strip()
    generate(chars, out, 2, excluded)
    for local in (False, True):
        retry(chars, out, 2, local, excluded)
    package(chars, out)
assert read(out / "summary.json")["targets"] == chars

initial = Path("build/ownership500")
res = {}
for k in read(out / "summary.json")["targets"]:
    ref = Path("data/confirmed") / f"{k}.json"
    if not ref.exists():
        ref = Path("data/reviewed") / ref.name
    truth = read(ref)
    masks = [mask(s) for s in truth["strokes"]]
    old, new = [
        measure(read(d / f"glyphs/{k}.json"), truth, masks) for d in [initial, out]
    ]
    qa = read(out / f"detail/{k}-qa.json")
    res[k] = dict(
        before=old,
        after=new,
        changed=read(initial / f"glyphs/{k}.json") != read(out / f"glyphs/{k}.json"),
        rules=read(out / f"detail/{k}.json")["changes"],
        alignment=read(out / f"detail/{k}.json")["matches"][0].get("alignment"),
        state=qa["verdict"]["verdict"],
    )
print(
    len(res),
    Counter((r["before"]["strict"], r["after"]["strict"]) for r in res.values()),
)
for phase in ["before", "after"]:
    print(phase, sum(sum(i < 0.90 for i in r[phase]["iou"]) for r in res.values()))
print("changed", "".join(k for k, r in res.items() if r["changed"]))
print(
    "improved",
    "".join(
        k for k, r in res.items() if not r["before"]["strict"] and r["after"]["strict"]
    ),
)
print(
    "lost",
    [
        (k, i + 1, round(a, 2), round(b, 2))
        for k, r in res.items()
        for i, (a, b) in enumerate(zip(r["before"]["iou"], r["after"]["iou"]))
        if a >= 0.90 > b
    ],
)
print(
    "wrong but passed",
    "".join(
        k
        for k, r in res.items()
        if not r["after"]["strict"] and r["state"] == "machine_pass"
    ),
)
Path("reports/shape-recheck.json").write_text(
    json.dumps(res, ensure_ascii=False, indent=2)
)
