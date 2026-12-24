"""Replay automatic classification separately from fixed reference labels."""

import json
from hashlib import sha256
import subprocess
import sys
from collections import Counter
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from bench.stroke_summary import PRODUCTION
from engine.admission import read


def build(out):
    atlas = ROOT / "data/candidates/stroke_atlas"
    data = json.loads((atlas / "atlas.js").read_text().split("=", 1)[1][:-1])
    glyphs = data["glyphs"]
    items = {}
    hashes = {}
    forms = {}
    active = {
        group
        for g in glyphs.values()
        if g["src"] in PRODUCTION
        for group in g["pathsGroups"]
    }
    for group in active:
        n, _, _, vec = data["groups"][group]
        forms.setdefault(n, set()).add(vec[0])
    counts = Counter()
    changed = []
    total = 0
    with subprocess.Popen(
        ["node", "engine/classify_cut.mjs"],
        cwd=ROOT,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    ) as proc:

        def classify(k, seq, paths, lines=None):
            print(
                json.dumps(dict(k=k, seq=seq, paths=paths, lines=lines)),
                file=proc.stdin,
                flush=True,
            )
            return json.loads(proc.stdout.readline())

        for k, g in glyphs.items():
            if g["src"] not in PRODUCTION:
                continue
            paths = [data["paths"][j] for j in g["paths"]]
            labels = classify(k, g["seq"], paths)
            for i, (group, v) in enumerate(zip(g["pathsGroups"], labels, strict=True)):
                total += 1
                name, _, _, u = data["groups"][group]
                base = g.get("baseGroups", {}).get(str(i), group)
                if v != g.get("inferred", {}).get(str(i), data["groups"][base][3]):
                    raise ValueError(
                        f"stale atlas or inconsistent classifier {k}{i + 1}"
                    )
                if u == v:
                    continue
                counts[name] += 1
                drawing = "".join(
                    f'<path d="{escape(p)}"/>' for j, p in enumerate(paths) if j != i
                )
                hashes[k] = sha256(json.dumps(paths).encode()).hexdigest()
                items[f"{k}-{i + 1}"] = dict(
                    char=k,
                    stroke=i + 1,
                    name=name,
                    confirmed=u,
                    inferred=v,
                    options=[
                        sorted(forms[name] | {v[0]}),
                        ["无", "直", "弧"] if name.startswith("竖") or name == "撇" else ["无", "有"],
                        *[["无", "有"] for _ in range(3)],
                    ],
                    fingerprint=hashes[k],
                    picture=f'<svg viewBox="0 -900 1024 1024"><g transform="scale(1,-1)" fill="#dce5e2">{drawing}<path fill="#007663" d="{escape(paths[i])}"/></g></svg>',
                )
        strokes = 0
        for k in read(out / "summary.json")["targets"]:
            if not (out / "detail" / f"{k}-qa.json").exists():
                continue
            g = read(out / "glyphs" / f"{k}.json")
            d = read(out / "detail" / f"{k}.json")
            seq = glyphs[k]["seq"] if k in glyphs else [[n] for n in d["names"]]
            a, b = [
                classify(k, seq, g["strokes"], lines)
                for lines in (d["guides"], g["medians"])
            ]
            strokes += len(a)
            changed.extend(
                (k, i) for i, (u, v) in enumerate(zip(a, b, strict=True), 1) if u != v
            )
        proc.stdin.close()
    if proc.returncode or changed:
        raise ValueError(f"guide-dependent labels {changed}")
    payload = json.dumps(
        dict(
            batch=out.name,
            items=items,
            glyphs=hashes,
            axes=data["axes"],
            total=total,
            strokes=strokes,
        ),
        ensure_ascii=False,
        separators=(",", ":"),
    ).replace("</", "<\\/")
    html = (
        (ROOT / "bench/dimension_review.html").read_text().replace("DATA_HERE", payload)
    )
    (out / "dimensions.html").write_text(html)
    print(total, strokes, counts)


if __name__ == "__main__":
    build(Path(sys.argv[1]))
