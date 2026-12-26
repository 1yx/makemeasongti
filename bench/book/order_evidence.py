"""Read archived four-way review documents and current drafts, never sign them off.

Run from the repository root with PYTHONPATH=. and the project Python environment.
The supplied notes are observations, not a source of production glyph assignments.
"""
import argparse
import csv
import hashlib
import json
from pathlib import Path

from shapely.geometry import LineString, Point
from shapely.ops import unary_union

from engine.outlines import parse, shape


def read(path):
    return json.loads(path.read_bytes())


def save(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False, indent=2) + "\n")


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def notches(native):
    """Small return wedges visible in the original font path before segmentation."""
    result = []
    for pts, _, edges, _ in parse(native):
        for a, b in edges:
            d = b - a
            axis = int(abs(d[1]) > abs(d[0]))
            if abs(d[axis]) < 26 or abs(d[1-axis]) > 0.001:
                continue
            for q, delta in ((a, -1), (b, 1)):
                n = len(pts)
                pos = int(((pts - q)**2).sum(axis=1).argmin())
                z = pts[(pos + delta) % n]
                dept = abs(z[1-axis] - q[1-axis])
                if not (0.5 < dept <= 8 and abs(z[axis]-q[axis]) <= 9):
                    continue
                for step in range(2, 10):
                    lo, hi = pts[(pos+delta*(step-1)) % n], pts[(pos+delta*step) % n]
                    if (hi[1-axis] - lo[1-axis]) * (z[1-axis] - q[1-axis]) >= 0:
                        break
                    if (hi[1-axis]-q[1-axis])*(z[1-axis]-q[1-axis]) > 0:
                        continue
                    t = (q[1-axis]-lo[1-axis])/(hi[1-axis]-lo[1-axis])
                    crossing = lo + (hi-lo)*t
                    span = abs(crossing[axis]-q[axis])
                    if 0.1 < span < 11:
                        result.append(dict(axis="vertical" if axis else "horizontal",
                                           depth_px=round(float(dept*100/1024),3),
                                           points=[[round(float(x),4) for x in p] for p in (crossing,z,q)]))
                    break
    return result


def contour_report(glyph, native):
    parts = [shape(parse(s)) for s in glyph["strokes"]]
    lines = [LineString(line) for line in glyph["medians"]]
    if not all(p.is_valid and p.geom_type == "Polygon" and not p.is_empty for p in parts):
        raise ValueError("笔画轮廓无效 " + glyph["char"])
    union = unary_union(parts)
    ink = shape(parse(native["path"]))
    marks = notches(native["path"])
    for item in marks:
        peak = Point(item["points"][1])
        item["strokes"] = [i for i, p in enumerate(parts, 1) if peak.distance(p.boundary) < .1]
    details = []
    for i, (p, line) in enumerate(zip(parts, lines, strict=True), 1):
        details.append({
            "stroke": i, "path_area": round(p.area, 4),
            "outside": round(line.difference(p).length, 4),
            "self_cross": not line.is_simple,
            "start": [round(v, 2) for v in line.coords[0]],
            "end": [round(v, 2) for v in line.coords[-1]],
            "bbox": [round(v, 2) for v in p.bounds],
        })
    return union, dict(
        extra_px2=round(union.difference(ink).area * (100/1024)**2, 6),
        missing_px2=round(ink.difference(union).area * (100/1024)**2, 6),
        native_wedges=marks, details=details,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--book", type=Path, default=Path("build/book_11062"))
    parser.add_argument("--snapshot", type=Path, default=Path("build/dual_round10_inc03"))
    parser.add_argument("--tsv", type=Path, default=Path("../../vendor/gsc/汉字笔顺表_通用规范汉字8105.tsv"))
    args = parser.parse_args()
    root, out = args.book, args.book / "order"
    source = {k:v for k,v in read(args.snapshot / "results.json").items() if v["state"] == "四象限待复核"}
    notes, inputs = read(out / "notes.json"), read(root / "input.json")
    catalog = read(root / "data/catalog.json")["characters"]
    with args.tsv.open(encoding="utf-8-sig") as f:
        reference = {row["汉字"]:row["笔顺码（1横2竖3撇4点/捺5折）"] for row in csv.DictReader(f, delimiter="\t")}
    with Path("vendor/makemeahanzi/graphics.txt").open() as f:
        kai = {g["character"]:g for g in map(json.loads, f) if g["character"] in source}
    docs = {p.stem:p for p in (out / "glyphs").glob("*.json")}
    if source.keys() != notes.keys() or not docs.keys() <= notes.keys():
        raise ValueError("复核清单或改稿不在当前快照内")
    if len(reference) != 8105:
        raise ValueError("官方笔顺表长度有误")
    results = {}
    records = {}
    for k, meta in source.items():
        entry = notes[k]
        folder = Path(meta["folder"])
        original = folder / f"glyphs/{k}.json"
        previous, current = read(original), read(docs.get(k, original))
        official = reference.get(k)
        if inputs[k]["official"] != official:
            raise ValueError("输入表与官方笔顺码冲突 " + k)
        count = inputs[k]["count"]
        if not (current["char"] == k and len(current["strokes"]) == len(current["medians"]) == count):
            raise ValueError("笔数或字标识有误 " + k)
        changed = [j for j in range(1, count+1)
                   if any(previous[f][j-1] != current[f][j-1] for f in ("strokes","medians"))]
        if bool(changed) != (k in docs) or not set(changed) <= set(entry["strokes"]):
            raise ValueError("改稿与证据笔号不符 " + k + repr(changed))
        if not all(0 < j <= count for j in entry["strokes"]):
            raise ValueError("疑笔编号无效 " + k)
        native = read(root / f"data/font-inputs/{ord(k):x}.json")
        if native["char"] != k:
            raise ValueError("原字体字标识错误 " + k)
        union, data = contour_report(current, native)
        if changed:
            old = unary_union([shape(parse(s)) for s in previous["strokes"]])
            data["ink_delta_px2"] = round(old.symmetric_difference(union).area * (100/1024)**2, 8)
        results[k] = data
        old_flags = read(folder/f"detail/{k}-qa.json")["quad_checks"]["issues"]
        strokes = sorted(set(entry["strokes"]))
        records[k] = dict(
            changed=bool(changed), changed_strokes=changed, strokes=strokes,
            kind=entry["kind"], basis=entry["basis"],
            status="修订候选" if changed else "待独立复核",
            official=official, catalog_code=catalog[k]["code"],
            count=count, kai_count=len(kai[k]["medians"]),
            source_sha256=sha(original), draft_sha256=sha(docs.get(k, original)),
            source_axes=sorted({issue["axis"] for issue in old_flags}),
            font_issue=bool(data["native_wedges"]),
            font_evidence=dict(
                outline_sha256=native["hash"], font_sha256=native["font_sha256"],
                observation=("原字轮廓可见短折返，成因及是否属于设计缺陷待定。按 100px 字框记录深度。"
                             if data["native_wedges"] else "未检出与横竖边相接的微小折返。"),
                marks=data["native_wedges"],
            ),
            extra_px2=data["extra_px2"], missing_px2=data["missing_px2"],
        )
    save(out/"measurements.json", results)
    save(out/"records.json", records)
    summary = dict(
        documents=len(records), revised=len(docs),
        official=sum(bool(v["official"]) for v in records.values()),
        font_wedges=sum(len(v["native_wedges"]) for v in results.values()),
        max_missing_px2=max(v["missing_px2"] for v in results.values()),
        max_extra_px2=max(v["extra_px2"] for v in results.values()),
        max_ink_delta_px2=max(v.get("ink_delta_px2",0) for v in results.values()),
        max_median_outside=max(p["outside"] for v in results.values() for p in v["details"]),
        self_cross=sum(p["self_cross"] for v in results.values() for p in v["details"]),
        table_sha256=sha(args.tsv), snapshot_sha256=sha(args.snapshot/"results.json"),
        evidence_sha256=sha(out/"measurements.json"), records_sha256=sha(out/"records.json"),
    )
    save(out/"summary.json", summary)
    print(summary)


if __name__ == "__main__":
    main()
