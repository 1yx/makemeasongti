"""Independent measurements of saved paths, original ink, medians and signed archives.

No cut guide, retrieval score, outline comparison, or inferred shape features are inputs.
No threshold here signs off a production glyph.
"""
from collections import Counter
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from shapely.geometry import LineString, Point
from shapely.ops import unary_union

from engine.outlines import parse, shape

ROOT = Path("build/book_11062")
OUT = ROOT / "review"
SNAP = Path("build/dual_round10_inc03")


def read(p):
    return json.loads(Path(p).read_bytes())


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def saved(k, source):
    return Path(source[k]["folder"]) / "glyphs" / f"{k}.json"


def subset():
    return {k: v for k, v in read(SNAP / "results.json").items()
            if v["state"] in ("验收待复核", "阻断或证据不足")}


def historic(k):
    confirmed = read("data/confirmed/index.json").get(k)
    p = Path(f"data/confirmed/{k}.json")
    if confirmed and p.is_file() and confirmed["glyph_sha256"] == sha(p.read_bytes()):
        return p, "confirmed"
    note = Path(f"data/reviews/{ord(k):x}.json")
    p = Path(f"data/reviewed/{k}.json")
    if not (note.is_file() and p.is_file()):
        return None, ""
    r = read(note)
    if (r.get("confirmed") is True and r.get("decision") in ("reviewed_pass","automatic_pass")
        and r.get("glyph_sha256") == sha(json.dumps(read(p),ensure_ascii=False,separators=(",",":")).encode())):
        return p, r["decision"]
    return None, ""


def poly(path):
    return shape(parse(path))


def assess(g, ink, archive=None):
    paths = [poly(s) for s in g["strokes"]]
    lines = [LineString(a) for a in g["medians"]]
    if not len(paths) == len(lines) or not all(p.is_valid and not p.is_empty for p in paths):
        raise ValueError("无效的落盘笔画 "+g["char"])
    union = unary_union(paths)
    measures = []
    for i, (part, line) in enumerate(zip(paths,lines,strict=True),1):
        outside = line.difference(part)
        end_clear = [round(Point(p).distance(part.boundary) * (1 if part.covers(Point(p)) else -1),2)
                     for p in [line.coords[0], line.coords[-1]]]
        contacts = []
        for j, peer in enumerate(paths,1):
            if j == i or not part.intersects(peer):
                continue
            seam = part.boundary.intersection(peer.boundary).length
            overlap = part.intersection(peer).area
            if seam > .01 or overlap > .01:
                contacts.append([j,round(seam,2),round(overlap,2)])
        native = part.boundary.intersection(ink.boundary).length
        shares = unary_union([paths[j-1] for j, _, area in contacts if area])
        item = dict(stroke=i,area=round(part.area,2),native_length=round(native,2),
                    contacts=contacts,exclusive=round(part.difference(shares).area,2),
                    comp=len(getattr(part,"geoms",[part])),holes=sum(len(p.interiors) for p in getattr(part,"geoms",[part])),
                    line=round(line.length,2),outside=round(outside.length,3),end_clear=end_clear,
                    self_cross=not line.is_simple)
        if archive and len(archive["strokes"]) == len(paths):
            old = poly(archive["strokes"][i-1])
            diff = part.symmetric_difference(old)
            item["archive_diff"] = round(diff.area,3)
            item["archive_iou"] = round(part.intersection(old).area / part.union(old).area,5)
            ref = archive['medians'][i-1]
            line_ends = np.array([line.coords[0],line.coords[-1]])
            old_ends = np.array([ref[0],ref[-1]])
            costs = [float(np.linalg.norm(line_ends-h,axis=1).sum()) for h in (old_ends,old_ends[::-1])]
            item["archive_end"] = [round(x,2) for x in costs]
        measures.append(item)
    return dict(missing=round(ink.difference(union).area,4),
                overflow=round(union.difference(ink).area,4),checks=measures)


def process(folder):
    rows = subset()
    target = OUT / ("evidence" if folder else "baseline")
    target.mkdir(exist_ok=True)
    stats = Counter()
    for k,v in rows.items():
        file = folder / f"{k}.json" if folder else saved(k,rows)
        if not file.is_file():
            continue
        old, kind = historic(k)
        g = read(file)
        src = ROOT / f"data/font-inputs/{ord(k):x}.json"
        identity = dict(glyph_sha256=sha(file.read_bytes()),ink_sha256=sha(src.read_bytes()),
                        archive=str(old) if old else None, archive_kind=kind,
                        archive_sha256=sha(old.read_bytes()) if old else None)
        path=target/f"{k}.json"
        d=read(path) if path.is_file() else {}
        if not d or any(value != d.get(key) for key,value in identity.items()):
            d = assess(g,poly(read(src)["path"]),read(old) if old else None)
            d.update(identity)
            path.write_text(json.dumps(d,ensure_ascii=False,separators=(",",":")))
        stats[kind or "no archive"] += 1
        stats["多分量或孔洞"] += any(m["comp"]>1 or m["holes"] for m in d["checks"])
        stats["中线有越界"] += any(m["outside"]>0 for m in d["checks"])
        stats["中线自交"] += any(m["self_cross"] for m in d["checks"])
        stats["墨迹残差大于1"] += max(d["missing"], d["overflow"])>1
    print(stats)


if __name__ == "__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--glyphs",type=Path)
    process(p.parse_args().glyphs)
