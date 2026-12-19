"""Publish an offline index of actual outlines. No generation or admission writes."""

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from bench.stroke_summary import fixed_references, fingerprint
from bench.atlas_sync import AtlasSync
from engine.admission import production_seeds, read, vetoes, digest


def build(out=None):
    data = ROOT / "data"
    out = out or data / "candidates/stroke_atlas"
    out.mkdir(exist_ok=True, parents=True)
    cat = read(data / "catalog.json")["characters"]
    trends = read(data / "stroke-trends/index.json")
    history = {}
    for name, entry in trends["names"].items():
        for trend, items in entry["sigs"].items():
            for k, i, *_ in items:
                assert cat[k]["sequence"][i - 1][0] == name
                history.setdefault(k, {})[i] = trend
    veto = vetoes(data)
    # Keep pending rejections editable. They cannot vote or donate.
    pool = production_seeds(data, veto, include_pending=False)
    decisions = read(data / "confirmed/index.json")
    extra = data / "candidates/gsc1_quad3500/glyphs"
    examples = set("扣你打于")
    glyphs = {}
    paths = []
    indices = {}

    def intern(s):
        if s not in indices:
            indices[s] = len(paths)
            paths.append(s)
        return indices[s]

    for k, c in cat.items():
        if k not in history and k not in pool and k not in examples:
            continue
        old = read(data / f"reviewed/{k}.json") if k in history else None
        if k in pool:
            f, _, kind = pool[k]
            if kind == "human":
                kind = "confirmed" if k in decisions else "reviewed"
        elif k in examples:
            f, kind = extra / f"{k}.json", "example"
        else:
            f, kind = data / f"reviewed/{k}.json", "archive"
        g = read(f)
        assert g["char"] == k and len(g["strokes"]) == len(c["sequence"])
        if kind != "archive":
            assert digest(f.read_bytes()) not in veto.get(k, {})
        glyphs[k] = dict(
            seq=c["sequence"],
            pathsLines=g["medians"],
            oldLines=old["medians"] if old else None,
            src=kind,
            paths=[intern(s) for s in g["strokes"]],
            old=[intern(s) for s in old["strokes"]] if old else None,
            trend=[history.get(k, {}).get(i + 1) for i in range(len(c["sequence"]))],
        )
    assert len(history) == trends["chars"]
    assert sum(len(v["old"] or []) for v in glyphs.values()) == trends["strokes"]
    # Preserve approved labels only on the exact reviewed reference version.
    # Cut classification never reads these labels or their hashes.
    hashes = read(ROOT / "bench/atlas_reference_hashes.json")
    for (name, vec), refs in fixed_references().items():
        for k, slot in refs:
            g = glyphs.get(k)
            if not g or k not in pool:
                continue
            i = slot - 1
            if g["seq"][i][0] == name and fingerprint(
                paths[g["paths"][i]], g["pathsLines"][i]
            ) == hashes.get(k + str(slot)):
                g.setdefault("confirmedLabels", {})[i] = vec
                g.setdefault("referenceLines", {})[i] = g["pathsLines"][i]
    payload = json.dumps(
        dict(glyphs=glyphs, paths=paths), ensure_ascii=False, separators=(",", ":")
    )
    subprocess.run(
        ["node", "bench/stroke_classes.mjs", str(out), sys.executable],
        input=payload,
        text=True,
        cwd=ROOT,
        check=True,
    )
    review = data / "dimension-reviews/dim3.json"
    AtlasSync(out, fresh=True).publish(read(review) if review.exists() else {})
    (out / "index.html").write_text(
        (ROOT / "bench/stroke_atlas.html")
        .read_text()
        .replace("/* CONTOUR_SVG */", (ROOT / "engine/contour_svg.js").read_text())
    )


if __name__ == "__main__":
    build()
