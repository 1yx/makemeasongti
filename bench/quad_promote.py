"""Recheck completed candidates against production templates without rewriting the run."""

import sys, json
import numpy as np
from pathlib import Path
from collections import Counter

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine.rejected_layout import policies, repair_proof
from engine.admission import read, digest, templates, production_seeds, vetoes, donor_holds
from engine.quad_audit import references, measure_quad, decide, sample
from engine.outlines import parse, shape


def reordered(old, new, names, issues):
    """Require reciprocal assignment, unchanged strokes, and unambiguous vertical order."""
    if not issues or any(x["axis"] != "order" for x in issues):
        return False
    ids = sorted({s - 1 for x in issues for s in x["strokes"]})
    if len(ids) != 2:
        return False
    i, j = ids
    if j != i + 1 or names[i] != "横" or names[j] != "横":
        return False
    a, b = new["medians"][i], new["medians"][j]
    if old["medians"][i : j + 1] != [b, a]:
        return False
    if min(y for x, y in a) - max(y for x, y in b) < 40:
        return False
    if min(a[-1][0], b[-1][0]) - max(a[0][0], b[0][0]) < 50:
        return False
    if any(
        np.linalg.norm(sample(x) - sample(y), axis=1).max() > 2
        for n, (x, y) in enumerate(zip(old["medians"], new["medians"]))
        if n not in ids
    ):
        return False
    for n, s in enumerate(new["strokes"]):
        prev = old["strokes"][j if n == i else i if n == j else n]
        left, right = shape(parse(prev)), shape(parse(s))
        if left.intersection(right).area < 0.98 * left.union(right).area:
            return False
    return True


def audit(g, kai, font, seq):
    polys = [shape(parse(s)) for s in g["strokes"]]
    return decide(measure_quad(g, kai, font, polys, seq))


def promote(base, commit=False):
    data = Path("data")
    chars = read(base / "plan.json")["chars"]
    if read(base / "summary.json")["failed"]:
        raise ValueError("incomplete generation")
    source = data / "candidates" / base.name / "glyphs"
    seq = read(data / "catalog.json")["characters"]
    veto = vetoes(data)
    held = donor_holds(data)
    locked = read(data / "confirmed/index.json")
    seeds = templates(data, "")
    active = production_seeds(data, veto)
    file = data / "quad-templates.json"
    pool = read(file) if file.exists() else {}
    rules = policies(data)
    for k in held - active.keys():
        pool.pop(k, None)
    report = {}
    for start in range(0, len(chars), 500):
        group = chars[start : start + 500]
        kai, font = references(group)
        for k in group:
            f = source / f"{k}.json"
            h = digest(f.read_bytes())
            g = read(f)
            q = read(base / f"detail/{k}-qa.json")
            v = q["verdict"]
            steps = seq[k]["sequence"]
            if (
                g["char"] != k
                or h != v["glyph_sha256"]
                or len(g["medians"]) != len(g["strokes"])
                or len(steps) != len(g["strokes"])
            ):
                raise ValueError("candidate mismatch " + k)
            new = audit(g, kai.get(k), font.get(k), steps)
            current = active.get(k)
            # Reassess this run from the incumbent it originally challenged.
            if pool.get(k, {}).get("file") == str(f.relative_to(data)):
                del pool[k]
                current = seeds.get(k)
            entry = report[k] = dict(
                sha256=h, issues=new, prior=current[1] if current else None
            )
            repair = repair_proof(rules.get(k), g) if k in held else None
            if (k in held and not repair) or h in veto.get(k, {}):
                entry["result"] = "human-veto"
                continue
            if (
                v["verdict"] != "machine_pass"
                or v["blocking"]
                or q["ownership_checks"]
                or q["quad_checks"]["issues"]
                or new
            ):
                entry["result"] = "review"
                continue
            if k in locked:
                entry["result"] = (
                    "confirmed" if current and current[1] == h else "protected"
                )
                continue
            if current:
                if current[1] == h:
                    entry["result"] = "same"
                    continue
                old = read(current[0])
                issues = audit(old, kai.get(k), font.get(k), steps)
                entry["old_issues"] = issues
                if not reordered(old, g, [s[0] for s in steps], issues):
                    entry["result"] = "compare" if issues else "retain"
                    continue
                entry["result"] = "replace"
            else:
                entry["result"] = "add"
            pool[k] = dict(
                file=str(f.relative_to(data)),
                sha256=h,
                qa_sha256=v["glyph_sha256"],
                machine=v["verdict"],
                quad="pass",
                replaces=seeds[k][1] if k in seeds else None,
            )
            if repair:
                pool[k]["repair"] = repair
    if commit:
        tmp = file.with_suffix(".tmp")
        tmp.write_text(json.dumps(pool, ensure_ascii=False, indent=2) + "\n")
        tmp.replace(file)
    path = data / "candidates" / base.name / "challenge.json"
    path.write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print(Counter(x["result"] for x in report.values()))
    for reason in ["replace", "compare", "human-veto"]:
        print(reason, "".join(k for k, r in report.items() if r["result"] == reason))
    print("active", len(production_seeds(data, veto)))


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("base", type=Path)
    parser.add_argument("--commit", action="store_true")
    args = parser.parse_args()
    promote(args.base, args.commit)
