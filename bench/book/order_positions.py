"""Collect page-level evidence for an independently reviewed printing-position queue."""
from collections import Counter
from pathlib import Path
from math import dist

from order_evidence import contour_report, read, save, sha
from engine.outlines import parse, shape
from shapely.ops import unary_union

BOOK = Path("build/book_11062")
OUT = BOOK / "order2"


def main():
    queue = read(OUT/"queue.json")
    notes = read(OUT/"annotations.json")
    inventory = read(BOOK/"input.json")
    notes_pages = read(OUT/"gf.json")
    old = read(Path("build/dual_round10_inc03/results.json"))
    peers = {k for k,v in old.items() if v["state"] != "通过"}
    if peers.intersection(queue) or notes.keys() != queue.keys():
        raise ValueError("复核名单重叠或记录不全")
    records = {}
    details = {}
    for k, info in queue.items():
        source = Path(info["source"])
        if info["audit"]["sha256"] != sha(source):
            raise ValueError("原稿已变化 "+k)
        previous = read(source)
        alternate = OUT/f"glyphs/{k}.json"
        doc = alternate if alternate.exists() else source
        current = read(doc)
        warnings = [item for item in info["audit"]["issues"] if item[0]=="规范笔位"]
        ids = set(i[1] for i in info["audit"]["issues"])
        ids.update(i[2] for i in warnings if i[2])
        native = read(BOOK/f"data/font-inputs/{ord(k):x}.json")
        union, evidence = contour_report(current, native)
        count = inventory[k]["count"]
        code = inventory[k]["official"]
        if (current["char"] != k or len(current["strokes"]) != len(code)
                or len(current["medians"]) != count or len(code) != count):
            raise ValueError("字或笔数不符 "+k)
        changes = [j for j in range(1,count+1)
                   if any(previous[f][j-1] != current[f][j-1] for f in ("strokes","medians"))]
        ids.update(changes)
        page = info["audit"]["page"]
        if notes_pages[k]["page"] != page or "".join(a[2] for a in notes_pages[k]["slots"]) != code:
            raise ValueError("印刷笔顺与规范不一致 "+k)
        tables = [read(folder/f"{page}.json")[k]["marks"] for folder in
                  (BOOK/"standard",BOOK/"standard-vector",OUT/"vector-aligned")]
        if any(len(row) != count for row in tables) or any(not v for v in tables[-1]):
            raise ValueError("印刷单元位置缺失 "+k)
        observed = []
        for j, (raster, raw, aligned) in enumerate(zip(*tables),1):
            observed.append(dict(stroke=j, raster=raster, vector=raw, aligned=aligned,
                                 shift=round(dist(raster[:2],raw[:2]),3) if raster else None))
        evidence["printing"] = observed
        if changes:
            archive = unary_union([shape(parse(s)) for s in previous["strokes"]])
            evidence["ink_delta_px2"] = round(union.symmetric_difference(archive).area*(100/1024)**2,8)
        details[k] = evidence
        records[k] = dict(
            source=str(source), changed=bool(changes), changed_strokes=changes,
            strokes=sorted(ids), kind="规范笔位", page=page, count=count, official=code,
            status="修订候选" if changes else "待独立复核",
            basis=f"GF 0023 第 {page} 页。"+notes[k],
            print_cells=str(OUT/f"gf/{k}.png"), source_sha256=sha(source), draft_sha256=sha(doc),
            font_issue=bool(evidence["native_wedges"]),
            font_evidence=dict(outline_sha256=native["hash"], font_sha256=native["font_sha256"],
                               marks=evidence["native_wedges"]),
            missing_px2=evidence["missing_px2"], extra_px2=evidence["extra_px2"],
        )
    save(OUT/"measurements.json",details)
    save(OUT/"records.json",records)
    stats = dict(documents=len(queue), revised=sum(d["changed"] for d in records.values()),
                 warning_counts=dict(Counter(w[0] for v in queue.values() for w in v["audit"]["issues"])),
                 pages=len({v["page"] for v in records.values()}), previous_set_overlap=len(peers.intersection(queue)),
                 max_median_outside=max(p["outside"] for v in details.values() for p in v["details"]),
                 max_ink_delta_px2=max(v.get("ink_delta_px2",0) for v in details.values()),
                 self_cross=sum(p["self_cross"] for v in details.values() for p in v["details"]),
                 records_sha256=sha(OUT/"records.json"))
    save(OUT/"summary.json",stats)
    print(stats)


if __name__ == "__main__":
    main()
