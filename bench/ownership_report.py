"""Compare frozen batches, then export a review page. Run from the V2 root."""

import hashlib
import json
import sys
from pathlib import Path

from compare import aggregate, mask, measure, read

sys.path.insert(0, str(Path("engine").resolve()))
from audit import apply_verdict, audit

focus = "述唐甩肆宪赌壮跌低齉绪"


def glyph(base, k):
    return read(f"build/{base}/glyphs/{k}.json")


def score(g, ref):
    return measure(g, ref, [mask(p) for p in ref["strokes"]])


def inspect_case(base, k, excluded):
    g = glyph(base, k)
    detail = read(f"build/{base}/detail/{k}.json")
    assert not any(m["char"] in excluded for m in detail["matches"])
    qa = read(f"build/{base}/detail/{k}-qa.json")
    status = qa["verdict"]["verdict"]
    hits = audit(g, detail["names"])
    if "ownership_checks" in qa:
        assert qa["ownership_checks"] == hits, (base, k, hits)
    if hits:
        apply_verdict(qa, hits)
        assert "stroke_ownership" in qa["verdict"]["blocking"]
    return (
        hits,
        status,
        [
            m["alternative"]["char"] + "→" + m["char"]
            for m in detail["matches"]
            if m.get("alternative")
        ],
    )


def report():
    results = {}
    page = {}
    for group, base in [("blind", "ownership500"), ("water", "ownership52")]:
        chars = Path(f"fixtures/{group}.txt").read_text().strip()
        rows = []
        for k in chars:
            a, b = glyph(group, k), glyph(base, k)
            hits, prev, _ = inspect_case(group, k, chars)
            residual, status, swaps = inspect_case(base, k, chars)
            row = dict(
                char=k,
                changed=a != b,
                hits=hits,
                residual=residual,
                prev=prev,
                status=status,
                swaps=swaps,
            )
            if group == "blind":
                ref = read(f"data/reviewed/{k}.json")
                row.update(before=score(a, ref), after=score(b, ref))
                if k in focus + "抵":
                    assert hits and not residual
                    assert row["after"]["strict"], k
                    if k in focus:
                        direct = glyph("final11", k)
                        defects, v, _ = inspect_case("final11", k, focus)
                        row["direct"] = score(direct, ref)
                        assert (
                            not defects
                            and v == "machine_pass"
                            and row["direct"]["strict"]
                        )
                    page[k] = dict(g=[a, b, ref], **row)
            rows.append(row)
        result = {
            key: "".join(r["char"] for r in rows if r[key])
            for key in ["changed", "hits", "residual", "swaps"]
        }
        if group == "blind":
            for key in ["before", "after"]:
                result[key] = aggregate(rows, key)
            for key, first, second in [
                ("gain", "before", "after"),
                ("loss", "after", "before"),
            ]:
                result[key] = "".join(
                    r["char"]
                    for r in rows
                    if not r[first]["strict"] and r[second]["strict"]
                )
            result["unchanged_confirmed"] = "".join(
                k
                for k in read("data/confirmed/index.json")
                if glyph(base, k) == read(f"data/confirmed/{k}.json")
            )
            for field, status in [("before", "prev"), ("after", "status")]:
                result[field]["pass_below_standard"] = "".join(
                    r["char"]
                    for r in rows
                    if r[status] == "machine_pass"
                    and not r[field]["strict"]
                    and r["char"] not in read("data/confirmed/index.json")
                )
        print(group, result, flush=True)
        results[group] = dict(summary=result, rows=rows)
    Path("build/ownership-report.json").write_text(
        json.dumps(results, ensure_ascii=False)
    )
    data = [page[k] for k in focus + "抵"]
    html = (
        Path("bench/ownership.html")
        .read_text()
        .replace("DATA_HERE", json.dumps(data, ensure_ascii=False))
    )
    Path("build/ownership.html").write_text(html)
    if "--export" in sys.argv:
        dest = Path("data/candidates/ownership-v1")
        dest.mkdir(parents=True, exist_ok=False)
        manifest = {}
        for row in data[:-1]:
            k = row["char"]
            file = Path(f"build/ownership500/glyphs/{k}.json")
            payload = file.read_bytes()
            (dest / file.name).write_bytes(payload)
            manifest[k] = dict(
                status="pending_review",
                sha256=hashlib.sha256(payload).hexdigest(),
                previous=hashlib.sha256(
                    Path(f"build/blind/glyphs/{k}.json").read_bytes()
                ).hexdigest(),
                rules=row["hits"],
                min_iou=min(row["after"]["iou"]),
                verdict=row["status"],
            )
        (dest / "index.json").write_text(
            json.dumps(manifest, indent=2, ensure_ascii=False)
        )


if __name__ == "__main__":
    report()
