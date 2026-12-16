"""Deterministic mutations of serialized candidates. Never write to a candidate or donor."""

from pathlib import Path
import json, sys
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine.quad_audit import (
    references,
    compare_lines,
    compare_shape,
    decide,
    sample,
    measure_quad,
    unsupported_extents,
)
from engine.outlines import parse, shape


def challenge(g, kai, font, metrics, polys):
    lines = g["medians"]
    n = len(lines)
    a = max(
        range(n), key=lambda i: np.linalg.norm(np.diff(lines[i], axis=0), axis=1).sum()
    )
    row = {}

    def check(kind, modified, target, axis):
        m = dict(metrics, outside=[])
        if kind == "foreign":
            m = measure_quad(dict(g, medians=modified), kai, font, polys)
        else:
            m["pairs"] = compare_lines(modified, kai)
            if kind == "cut":
                m["shape"] = compare_shape(modified, font)
                m["extents"] = unsupported_extents(modified, polys)
        relevant = [i for i in decide(m) if i["axis"] == axis]
        row[kind] = dict(
            strokes=target,
            hit=any(
                not i["strokes"] or set(i["strokes"]) & set(target) for i in relevant
            ),
        )
        if kind == "cut":
            row[kind]["hit"] = bool(relevant)

    change = lines.copy()
    change[a] = lines[a][::-1]
    check("reverse", change, [a + 1], "direction")
    change = lines.copy()
    change[a] = sample(lines[a])[:13].tolist()
    check("cut", change, [a + 1], "structure")
    if n > 1:
        b = (a + 1) % n
        change = lines.copy()
        change[a], change[b] = change[b], change[a]
        check("swap", change, [a + 1, b + 1], "order")
        change = lines.copy()
        other = [p for i, m in enumerate(lines) if i != a for p in (m[0], m[-1])]
        tail = lines[a][-1]
        change[a] = lines[a] + [
            max(other, key=lambda p: sum((x - y) ** 2 for x, y in zip(p, tail)))
        ]
        check("foreign", change, [a + 1], "structure")
    return row


def run(base, chars):
    kai, fonts = references(chars)
    results = {}
    for k in chars:
        g = json.loads((base / f"glyphs/{k}.json").read_text())
        if k not in kai or k not in fonts:
            continue
        polys = [shape(parse(s)) for s in g["strokes"]]
        m = measure_quad(g, kai[k], fonts[k], polys)
        if decide(m):
            continue
        results[k] = challenge(g, kai[k], fonts[k], m, polys)
    (base / "challenges.json").write_text(json.dumps(results, ensure_ascii=False))
    for t in ("swap", "reverse", "cut", "foreign"):
        valid = [k for k, r in results.items() if t in r]
        miss = "".join(k for k in valid if not results[k][t]["hit"])
        print(t, len(valid) - len(miss), len(valid), miss[:40])


if __name__ == "__main__":
    base = Path(sys.argv[1])
    run(base, json.loads((base / "plan.json").read_text())["chars"])
