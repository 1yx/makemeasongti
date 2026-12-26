"""Independently record physical stroke locations, never generate a verdict.

PYTHONPATH=. .venv/bin/python bench/book/order_families.py order12
PYTHONPATH=. .venv/bin/python bench/book/order_families.py order13

The queue selects the field samples. Notes and controls are observations on
specific files, not rules, and are rejected when the observed draft changes.
Read both same-code alternatives in each note alongside the original source.
"""
from argparse import ArgumentParser
from pathlib import Path
from urllib.parse import quote

import cv2
import numpy as np
from shapely.geometry import LineString

from bench.book.print_motion import observation, record
from engine.outlines import parse, shape

from order_silhouettes import red_masks, point
from order_variants import load_table, load_ids, snapshot, TABLE
from order_witness import BOOK, digest, external, packet, read, save


VENDOR = Path("../../vendor")
SYNTAX = VENDOR/"strokes/G/gf-3002-1999.pdf"
CJK = VENDOR/"makemeahanzi-tool/public/cjklib/strokeorder.csv"
GF = VENDOR/"standards/gf-0023-2020.pdf"
GIF = BOOK/"external/printed/readings.json"


def plate(path, char):
    """Read red ink on the public board, independent of any stroke count."""
    img = cv2.imread(str(path)).astype(np.int16)
    h, w = img.shape[:2]
    if (h+3)%153 or (w+3)%153:
        raise ValueError("图板网格尺寸变更 " + str(path))
    b,g,r = cv2.split(img)
    mask = (r>180) & (r-g>85) & (r-b>85)
    cells = []
    trace = []
    for y in range(0,h,153):
        for x in range(0,w,153):
            xy = np.argwhere(mask[y:y+150,x:x+150])[:,::-1]
            trace.append(len(xy))
            if len(xy) <= 10:
                continue
            if len(cells)+1 != len(trace):
                raise ValueError("红格间出现空格 " + str(path))
            cells.append(dict(origin=[x,y], centroid=point(xy.mean(0)),
                              box=np.r_[xy.min(0),xy.max(0)].tolist(),area=len(xy)))
    site = "https://www.hanzipi.com/"
    return dict(path=str(path), sha256=digest(path), cells=cells, pixel_counts=trace,
                page=site+quote(char)+".html", url=site+"pic/png/"+quote(char)+".png")


def movie(k, reading):
    src = GIF.parent/f"u{ord(k):x}.gif"
    if digest(src)!=reading["sha256"]:
        raise ValueError("动画原件版本变化 "+k)
    blocks = record(src)
    values = []
    for masks,ref in zip(blocks,reading["strokes"],strict=True):
        if observation(masks)!=ref:
            raise ValueError("动画时间读数变化 "+k)
        seen = np.zeros_like(masks[0])
        frames = []
        for m in masks:
            current = np.argwhere(m)[:,::-1]
            new = np.argwhere(m & ~seen)[:,::-1]
            seen |= m
            box = lambda t: np.r_[t.min(0),t.max(0)].tolist() if len(t) else None
            frames.append(dict(area=len(current),box=box(current),new_ink=len(new),
                               new_box=box(new),new_center=point(new.mean(0)) if len(new) else None))
        values.append(frames)
    return dict(path=str(src),url=reading["url"],sha256=reading["sha256"],frames=values)


def clearance(path,line):
    ink = shape(parse(path))
    axis = LineString(line)
    return [round(ink.boundary.distance(axis.interpolate(t,normalized=True))*100/1024,3)
            for t in (.1,.25,.5,.75,.9)]


def rows(chars):
    """Collect raw reference material before loading any of the target data."""
    cjk = {}
    for i,line in enumerate(CJK.read_text(encoding="utf-8-sig").splitlines(),1):
        if line[:1]=='"' and line[1:2] in chars and line[2:3]=='"':
            cjk.setdefault(line[1],[]).append(dict(line=i,text=line))
    red = {}
    for path in (BOOK/"visible-standard").glob("*.json"):
        for k,v in read(path).items():
            if k in chars:
                red_masks(v)
                red[k] = dict(path=str(path),sha256=digest(path),**v)
    refs = external({k:{} for k in chars})
    gf = load_table()
    ids = load_ids()
    auth = read(BOOK/"order-reference.json")
    annex = {key:read(BOOK/f"annex-{key}.json") for key in "bc"}
    kage = read(BOOK/"external/kage/segments.json")
    raw = {k:dict(ids=ids.get(k), gf=gf.get(k), red=red.get(k),
                  author=auth["codes"].get(k), cjk=cjk.get(k,[]),
                  b=annex["b"]["rows"].get(k), c=annex["c"]["rows"].get(k),
                  kage=kage["rows"].get(k), examples=refs[k]) for k in sorted(chars)}
    linked = dict(author={k:auth[k] for k in ("url","blob")},
                  kage={k:kage[k] for k in ("url","archive")},
                  **{k:{tag:t[tag] for tag in ("source","pdf_sha256")} for k,t in annex.items()})
    for tag,path in [("GF3002",SYNTAX),("GF0023",GF),("CJK",CJK),("tsv",TABLE)]:
        linked[tag] = dict(path=str(path),sha256=digest(path))
    linked["GF3002"].update(page=5, printed_page=2, section="4(3)",
                  url="https://www.moe.gov.cn/jyb_xwfb/moe_2082/siju/yywzxxgls/ztzl_yywzgfbz/"
                      "201001/W020150902457900316281.pdf#page=5")
    return raw,linked


def collect(folder):
    serial = "".join(read(folder/"queue.json"))
    notes = read(folder/"notes.json")
    if len(set(serial))!=len(serial) or not set(notes)<=set(serial):
        raise ValueError("复核队列与记录不符")
    chars = set(notes)
    for note in notes.values():
        chars.update(note["controls"])
    raw,linked = rows(chars)
    for k in sorted(chars):
        png = folder/f"hanzipi-u{ord(k):x}.png"
        if png.exists():
            raw[k]["plate"] = plate(png,k)
    if (folder/"animation.json").exists():
        ani = read(folder/"animation.json")
        latest = read(GIF)
        for k in notes:
            raw[k]["animation"] = ani["rows"][k]
            if raw[k]["animation"] != latest["rows"][k]:
                raise ValueError("动画证据版本变化 "+k)
            raw[k]["frames"] = movie(k,ani["rows"][k])
        linked["animation"] = {k:ani[k] for k in ("interpreter","sources")}
    save(folder/"sources.json",linked)
    for k,doc in raw.items():
        save(packet(folder/"input",k),doc)
    catalog = read(BOOK/"data/catalog.json")["characters"]
    manifest = read(BOOK/"manifest.json")
    final = {}
    for k in serial:
        if k not in notes:
            continue
        r = notes[k]
        path = Path(r.get("source",manifest[k]))
        if r["source_sha256"]!=digest(path):
            raise ValueError("源版本变化 "+k)
        doc = read(path)
        if doc["char"]!=k or not set(r["strokes"])<=set(range(1,len(doc["medians"])+1)):
            raise ValueError("字或笔号不符 "+k)
        ref = raw[k]
        if "public_plate_strokes" in r and max(r["public_plate_strokes"])>len(ref["plate"]["cells"]):
            raise ValueError("分步图缺笔 "+k)
        evidence = snapshot(k,doc)
        evidence.update(path=str(path),source_sha256=digest(path),medians=doc["medians"],
                        strokes=doc["strokes"], catalog=catalog[k]["code"],
                        clearance_locations=[.1,.25,.5,.75,.9],
                        boundary_distance_at_100_px=[clearance(path,axis) for path,axis in
                            zip(doc["strokes"],doc["medians"],strict=True)],
                        references={x:digest(packet(folder/"input",x)) for x in k+r["controls"]})
        dst = packet(folder/"evidence",k)
        save(dst,evidence)
        final[k] = dict(r, evidence_sha256=digest(dst), count=len(doc["strokes"]),
                        author=ref["author"], annex_c=(ref["c"] or {}).get("code"),
                        catalog=catalog[k]["code"], gf_controls={
                            x:raw[x]["red"]["page"] for x in r["controls"] if raw[x]["red"]},
                        missing_px2=evidence["missing_px2"],extra_px2=evidence["extra_px2"])
    save(folder/"records.json", final)
    summary = dict(total=len(serial),observed=len(final),changed=sum(r["changed"] for r in final.values()),
                   strokes=sum(r["count"] for r in final.values()),
                   selected=sum(len(r["strokes"]) for r in final.values()),
                   sources=len(raw),catalog_disagreement="".join(
                       k for k,r in final.items() if r["author"]!=r["catalog"]),
                   code_disagreement="".join(k for k,r in final.items() if r["author"]!=r["annex_c"]))
    save(folder/"summary.json",summary)
    print(summary)


if __name__=="__main__":
    ap=ArgumentParser()
    ap.add_argument("folder")
    collect(BOOK/ap.parse_args().folder)
