"""Compare two complete runs against the fingerprinted human rejection set."""
import json
import sys
from pathlib import Path
from collections import Counter
from shapely.ops import unary_union

from engine.admission import read, digest, donor_holds, production_seeds, vetoes
from bench.stroke_summary import independent_pins
from engine.outlines import parse, shape
from generate import effective_verdict
from bench.rejected_suite import CASES, assertions, possible_contacts

DATA = Path("data")
OUT = DATA / "candidates/rejected_recut"


def rejected_paths(k, record, atlas, pending, *, with_lines=False):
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
        lines = g["medians"]
    else:
        paths = [atlas["paths"][i] for i in atlas["glyphs"][k]["paths"]]
        lines = None
        if with_lines:
            for folder in (DATA / "candidates/gsc1_quad3500/glyphs", DATA / "reviewed"):
                file = folder / f"{k}.json"
                if file.exists() and (candidate := read(file))["strokes"] == paths:
                    lines = candidate["medians"]
                    break
    if k in pending and digest(json.dumps(paths).encode()) != pending[k]:
        raise ValueError("图谱驳回版本不符 " + k)
    return (paths, lines) if with_lines else paths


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
    seams, joints = {}, []
    for change in detail.get("changes", []):
        if change.get("rule") in ("相邻笔画联合切分", "框部竖头接缝", "竖折横段交叉补齐", "框部竖头去重",
                                   "撇折与横折钩双交叉", "贯穿交点笔身补齐", "横竖接触端平接", "包围部件分区对位", "提捺短接缝", "重复横画按原字分层", "接缝与贯穿横画复位", "端部接触复位"):
            joints.append(dict(rule=change["rule"], strokes=change["strokes"]))
        m = change.get("seam_source")
        if not m:
            continue
        if m["char"] in held:
            raise ValueError("驳回字参与接缝重定位 " + k)
        for j, slot in enumerate(m["slots"]):
            seams[slot] = m["char"] + str(m["source"] + j)
    for row in checks:
        if any(c in held and (c, i) not in independent_pins() for c, i in row.get("references", [])):
            raise ValueError("驳回字参与归纳 " + k)
    paths = detail.get("review_outlines")
    state, qa = "切分待复核", []
    if gate["passed"]:
        glyph = read(out / "glyphs" / f"{k}.json")
        paths = glyph["strokes"]
        v = effective_verdict(k, read(out / "detail" / f"{k}-qa.json"), glyph)
        state = "机器阻断" if v["blocking"] else (
            "机器通过" if v["verdict"] == "machine_pass" else "机器存疑")
        qa = v["blocking"] + v["soft"]
    return dict(paths=paths, state=state, qa=qa, joints=joints, trials=len(gate["trials"]),
                checks=[dict(name=r["name"], group=r["subclass"], reason=r["reason"],
                             donor=donors.get(r["stroke"]), source=r.get("source_class"),
                             whole=r.get("whole"), local=r.get("local"),
                             normalized=r.get("measurement",{}).get("normalized"),
                             raw=r.get("measurement",{}).get("features"),
                             proof=r.get("native_stem"), corner=r.get("corner_check"),
                             seam=seams.get(r["stroke"]),
                             projected=r.get("projected_from"),
                             location=r.get("location_error"),
                             refs=[c+str(i) for c,i in r.get("references", [])])
                        for r in checks])


def same_outline(left, right):
    """Allow only rounding from SVG curve restoration, including at thin seams."""
    if left == right:
        return True
    p, q = (shape(parse(s)) for s in (left, right))
    return (p.is_valid and q.is_valid and not p.is_empty and not q.is_empty
            and p.boundary.hausdorff_distance(q.boundary) < 1e-5
            and p.symmetric_difference(q).area < .001)


def changed(a, b):
    # Ignore subpixel serialization differences. Compare each stroke separately.
    result = []
    for i, (left, right) in enumerate(zip(a, b, strict=True), 1):
        if left == right:
            continue
        p, q = (shape(parse(s)).buffer(0) for s in (left, right))
        if p.symmetric_difference(q).area > 1 or p.boundary.hausdorff_distance(q.boundary) > 1:
            result.append(i)
    return result


def report(before, after):
    held = donor_holds()
    pending = read(DATA / "dimension-reviews/dim3.json")["rejected"]
    records = read(DATA / "rejected/index.json")
    atlas = json.loads((DATA / "candidates/stroke_atlas/atlas.js").read_text().split("=", 1)[1][:-1])
    prior = set(read(before / "summary.json")["targets"])
    chars = read(after / "summary.json")["targets"]
    if set(CASES) != set(chars) or not set(chars) <= held or not prior <= set(chars):
        raise ValueError("本轮必须覆盖上轮和全部回归用例，且均为驳回字")
    held -= production_seeds(DATA, vetoes()).keys()
    # Keep human review keys stable across consecutive report rebuilds,
    # including exact polygon matches written with different SVG syntax.
    page = OUT / "index.html"
    marker = '<script type="application/json" id="recutData">'
    payload = page.read_text().partition(marker)[2].partition("</script>")[0] if page.exists() else ""
    published = {row["k"]: row["b"] for row in json.loads(payload or "[]")}
    rows = []
    for k in chars:
        record = records.get(k, {})
        original = rejected_paths(k, record, atlas, pending)
        # The historical run may have used a source rejected since publication.
        # Only the new run must meet today's complete donor exclusion list.
        a = candidate(before, k, prior) if k in prior else None
        b = candidate(after, k, held)
        for run in (a, b):
            if run is None:
                continue
            run["contacts"], run["errors"] = assertions(k, run)
            prev = published.get(k)
            for i, (check, path) in enumerate(zip(run["checks"], run["paths"], strict=True)):
                check["fingerprint"] = digest((check["name"] + "|" + path).encode())
                if prev and i < len(prev["checks"]):
                    old = prev["checks"][i]
                    if (old.get("fingerprint") and check["name"] == old["name"]
                            and same_outline(prev["paths"][i], path)):
                        check["fingerprint"] = old["fingerprint"]
        if a:
            for i, (left, right) in enumerate(zip(a["checks"], b["checks"], strict=True)):
                if left["name"] == right["name"] and same_outline(a["paths"][i], b["paths"][i]):
                    right["fingerprint"] = left["fingerprint"]
        b["suspect"] = list(possible_contacts(b))
        fail = lambda run: [i for i,r in enumerate(run["checks"],1) if r["reason"]]
        delta = changed(a["paths"], b["paths"]) if a else []
        windows = {}
        for i in delta:
            left, right = [shape(parse(run["paths"][i-1])).buffer(0) for run in (a, b)]
            diff = left.symmetric_difference(right)
            # Ignore floating-point slivers from curve restoration when framing.
            pieces = [g for g in getattr(diff, "geoms", [diff]) if g.area > .01]
            windows[i] = (unary_union(pieces) if pieces else diff).bounds
        rows.append(dict(k=k, original=original, a=a, b=b, old=fail(a) if a else [], new=fail(b),
                         reason=record.get("reason","图谱人工驳回 · 整字切分错误"),
                         focus=CASES[k],
                         delta=delta, windows=windows,
                         since=changed(original, b["paths"])))
    for key in ("a","b"):
        print(key, Counter(r[key]["state"] for r in rows if r[key]),
              Counter(c["reason"] for r in rows if r[key] for c in r[key]["checks"] if c["reason"]))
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
