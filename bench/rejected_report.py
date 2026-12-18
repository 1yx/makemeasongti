"""Compare two complete runs against the fingerprinted human rejection set."""
import json
import sys
from pathlib import Path
from collections import Counter
from shapely.ops import unary_union

from engine.admission import read, digest, donor_holds
from engine.outlines import parse, shape
from generate import effective_verdict
from bench.rejected_suite import CASES, assertions, possible_contacts

DATA = Path("data")
OUT = DATA / "candidates/rejected_recut"


def rejected_paths(k, record, atlas, pending):
    if record:
        folder = {"v2-blind": Path("build/blind/glyphs"),
                  "reviewed": DATA / "reviewed"}.get(
                      record["source"], DATA / "candidates" / record["source"] / "glyphs")
        f = folder / f"{k}.json"
        g = read(f)
        compact = json.dumps(g, ensure_ascii=False, separators=(",", ":")).encode()
        if record["glyph_sha256"] not in (digest(f.read_bytes()), digest(compact)):
            f = DATA / "candidates/gsc1_quad3500/glyphs" / f"{k}.json"
            if digest(f.read_bytes()) != record["glyph_sha256"]:
                raise ValueError("驳回稿版本不符 " + k)
            g = read(f)
        paths = g["strokes"]
    else:
        paths = [atlas["paths"][i] for i in atlas["glyphs"][k]["paths"]]
    if k in pending and digest(json.dumps(paths).encode()) != pending[k]:
        raise ValueError("图谱驳回版本不符 " + k)
    return paths


def candidate(out, k, held):
    detail = read(out / "detail" / f"{k}.json")
    gate = detail["outline_gate"]
    checks = gate["checks"]
    donors = {}
    for m in detail["matches"]:
        if m["char"] in held:
            raise ValueError("驳回字参与迁移 " + k)
        for j, slot in enumerate(m["slots"]):
            donors[slot] = m["char"] + str(m["source"] + j)
    for row in checks:
        if any(c in held for c, _ in row.get("references", [])):
            raise ValueError("驳回字参与归纳 " + k)
    paths = detail.get("review_outlines")
    state, qa = "切分待复核", []
    if gate["passed"]:
        paths = read(out / "glyphs" / f"{k}.json")["strokes"]
        v = effective_verdict(k, read(out / "detail" / f"{k}-qa.json"))
        state = "机器阻断" if v["blocking"] else (
            "机器通过" if v["verdict"] == "machine_pass" else "机器存疑")
        qa = v["blocking"] + v["soft"]
    return dict(paths=paths, state=state, qa=qa, trials=len(gate["trials"]),
                checks=[dict(name=r["name"], group=r["subclass"], reason=r["reason"],
                             donor=donors.get(r["stroke"]), source=r.get("source_class"),
                             whole=r.get("whole"), local=r.get("local"),
                             normalized=r.get("measurement",{}).get("normalized"),
                             raw=r.get("measurement",{}).get("features"),
                             proof=r.get("native_stem"),
                             refs=[c+str(i) for c,i in r.get("references", [])])
                        for r in checks])


def changed(a, b):
    # Ignore subpixel serialization differences. Compare each stroke separately.
    result = []
    for i, (left, right) in enumerate(zip(a, b, strict=True), 1):
        if left == right:
            continue
        p, q = (shape(parse(s)).buffer(0) for s in (left, right))
        if p.symmetric_difference(q).area > 1:
            result.append(i)
    return result


def report(before, after):
    held = donor_holds()
    pending = read(DATA / "dimension-reviews/dim3.json")["rejected"]
    records = read(DATA / "rejected/index.json")
    atlas = json.loads((DATA / "candidates/stroke_atlas/atlas.js").read_text().split("=", 1)[1][:-1])
    chars = read(before / "summary.json")["targets"]
    if set(CASES) != set(chars) or not set(chars) <= held or chars != read(after / "summary.json")["targets"]:
        raise ValueError("两轮目标与当前驳回名单必须一致")
    rows = []
    for k in chars:
        record = records.get(k, {})
        original = rejected_paths(k, record, atlas, pending)
        a, b = [candidate(folder, k, held) for folder in (before, after)]
        for run in (a, b):
            run["contacts"], run["errors"] = assertions(k, run)
        b["suspect"] = list(possible_contacts(b))
        fail = lambda run: [i for i,r in enumerate(run["checks"],1) if r["reason"]]
        delta = changed(a["paths"], b["paths"])
        windows = {}
        for i in delta:
            left, right = [shape(parse(run["paths"][i-1])).buffer(0) for run in (a, b)]
            diff = left.symmetric_difference(right)
            # Ignore floating-point slivers from curve restoration when framing.
            pieces = [g for g in getattr(diff, "geoms", [diff]) if g.area > .01]
            windows[i] = (unary_union(pieces) if pieces else diff).bounds
        rows.append(dict(k=k, original=original, a=a, b=b, old=fail(a), new=fail(b),
                         reason=record.get("reason","图谱人工驳回 · 整字切分错误"),
                         focus=CASES[k],
                         delta=delta, windows=windows,
                         since=changed(original, b["paths"])))
    for key in ("a","b"):
        print(key, Counter(r[key]["state"] for r in rows),
              Counter(c["reason"] for r in rows for c in r[key]["checks"] if c["reason"]))
    for key in ("delta","since"):
        print(key, "".join(r["k"] for r in rows if r[key]))
    print("pass", "".join(r["k"] for r in rows if r["b"]["state"]=="机器通过"))
    print("focus unchanged", "".join(r["k"] for r in rows if r["focus"] and not set(r["focus"])&set(r["since"])))
    OUT.mkdir(exist_ok=True)
    payload = json.dumps(rows,ensure_ascii=False,separators=(",",":")).replace("</","<\\/")
    page = Path(__file__).with_suffix(".html").read_text()
    audit = Path("build/geometry_audit/report.json")
    if audit.exists():
        from bench.geometry_report import panel
        metrics = read(audit)
        if "checks" in metrics:
            page = page.replace("</header>", "</header>"+panel(metrics))
    (OUT/"index.html").write_text(page.replace("REJECTED_DATA",payload))


if __name__ == "__main__":
    report(*map(Path, sys.argv[1:]))
