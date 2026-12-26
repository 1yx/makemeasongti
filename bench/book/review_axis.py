"""Measure start/end, ink support and neighbours for an audit queue of suspect axes."""
import argparse
from collections import Counter
import json
from pathlib import Path
import subprocess

import cv2
from shapely.geometry import Point, LineString

from bench.book.review_board import miniature
from bench.book.review_evidence import ROOT, SNAP, OUT, assess, historic, read, sha, poly, subset
from bench.book.review_reference import native_notches
from engine.quad_audit import references, measure_quad, decide

TARGET=ROOT/"review3"


def queue():
    snapshot=read(SNAP/"results.json")
    first=subset()
    excluded={k for k,v in snapshot.items() if v["state"]!="通过"}
    for name in ("order","order2","drafts","review","review2"):
        place=ROOT/name
        f=place/"records.json"
        if f.is_file():
            excluded.update(read(f))
        excluded.update(p.stem for p in (place/"glyphs").glob("*.json"))
    rows={}
    prior={}
    for file in sorted((ROOT/"audit").glob("*.json")):
        k=file.stem
        r=read(file)
        ids=sorted(set(t[1] for t in r["issues"] if t[0]=="笔轴与笔类冲突"))
        if not ids:
            continue
        if k in first:
            prior[k]=ids
            continue
        if k in excluded or any(t[0]=="规范笔位" for t in r["issues"]):
            continue
        source=Path(snapshot[k]["folder"]) if k in snapshot else ROOT/"final"
        path=source/f"glyphs/{k}.json"
        if sha(path.read_bytes())!=r["sha256"]:
            raise ValueError(f"摘要与预查不符 {k}")
        rows[k]=dict(ids=ids,path=str(path),sha256=r["sha256"],page=r.get("page"))
    return rows,prior


def prepare():
    (TARGET/"glyphs").mkdir(exist_ok=True,parents=True)
    (TARGET/"evidence").mkdir(exist_ok=True)
    rows,prior=queue()
    edits=Path(__file__).with_name("review_axis_edits.json")
    changes=read(edits) if edits.exists() else {}
    catalog=read(ROOT/"data/catalog.json")["characters"]
    groups=[]
    for k,entry in rows.items():
        raw=Path(entry["path"]).read_bytes()
        g=json.loads(raw)
        if k in changes:
            t=changes[k]
            if t["base_sha256"]!=sha(raw):
                raise ValueError(k+" 原件已变更")
            for number,part in t["changes"].items():
                i=int(number)-1
                g["strokes"][i],g["medians"][i]=part["path"],part["median"]
            raw=json.dumps(g,ensure_ascii=False,separators=(",",":")).encode()
        if not len(g["medians"])==len(g["strokes"])==len(catalog[k]["sequence"]) or g["char"]!=k:
            raise ValueError(k+" 字头或笔数不对")
        (TARGET/f"glyphs/{k}.json").write_bytes(raw)
        groups.append((k,g,entry["ids"],"疑笔"))
    for k,ids in prior.items():
        groups.append((k,read(OUT/f"glyphs/{k}.json"),ids,"前批"))
    groups.sort(key=lambda g:(catalog[g[0]]["sequence"][g[2][0]-1][1],g[0]))
    miniature(groups,"axis",TARGET)
    full=[(k,g,list(range(1,len(g["medians"])+1)),"全笔") for k,g,ids,label in groups]
    miniature(full,"all",TARGET)
    (TARGET/"queue.json").write_text(json.dumps(dict(rows=rows,prior=prior,order=[t[0] for t in groups]),ensure_ascii=False))
    print("主批",len(rows),"前批",len(prior),flush=True)
    subprocess.run(["node","bench/book/review_canvas.mjs","--third"],check=True)


def probe(g,i,ink,seq,checks):
    median=g["medians"][i-1]
    part=poly(g["strokes"][i-1])
    path=LineString(median)
    start=Point(median[0])
    end=Point(median[-1])
    nearest=lambda p:(round(p.distance(part.boundary),2),round(p.distance(ink.boundary),2))
    positions=[0,.10,.25,.5,.75,.9,1]
    samples=[path.interpolate(t,normalized=True) for t in positions]
    a,b,c,d=part.bounds
    common = checks[i-1]["contacts"]
    # Report data, including any reversals and suspiciously long untraced tips.
    return dict(stroke=i,name=seq[i-1][0],component=seq[i-1][1],
                start=median[0],end=median[-1],samples=[(round(p.x,2),round(p.y,2)) for p in samples],
                clearance=[nearest(p) for p in samples],contacts=common,
                start_to_bottom=round(start.y-b,2),end_to_top=round(d-end.y,2),
                dx=round(end.x-start.x,2),dy=round(end.y-start.y,2),
                width=round(c-a,2),height=round(d-b,2),
                back_y=round(sum(max(0,s[1]-t[1]) for s,t in zip(median,median[1:])),2),
                component_count=checks[i-1]["comp"],outside=checks[i-1]["outside"])


def measure():
    cv2.setNumThreads(1)
    q=read(TARGET/"queue.json")
    catalog=read(ROOT/"data/catalog.json")["characters"]
    profiles={}
    todo=[]
    for k in q["order"]:
        f=TARGET/f"evidence/{k}.json"
        origin=OUT if k in q["prior"] else TARGET
        p=origin/f"glyphs/{k}.json"
        native=ROOT/f"data/font-inputs/{ord(k):x}.json"
        if f.exists():
            e=read(f)
            if (e["glyph_sha256"]==sha(p.read_bytes()) and e["ink_sha256"]==sha(native.read_bytes())
                    and e["analysis_sha256"]==sha(Path(__file__).read_bytes())):
                profiles[k]=e["profile"]
                continue
        todo.append(k)
    kai,heiti=references("".join(todo)) if todo else ({},{})
    for k in todo:
        prior=k in q["prior"]
        origin=OUT if prior else TARGET
        p=origin/f"glyphs/{k}.json"
        native=ROOT/f"data/font-inputs/{ord(k):x}.json"
        g=read(p)
        src=read(native)["path"]
        ink=poly(src)
        seq=catalog[k]["sequence"]
        ids=q["prior"][k] if prior else q["rows"][k]["ids"]
        archive,kind=historic(k)
        e=assess(g,ink,read(archive) if archive else None)
        quad=measure_quad(g,kai.get(k),heiti.get(k),[poly(s) for s in g["strokes"]],seq)
        profiles[k]=[probe(g,i,ink,seq,e["checks"]) for i in ids]
        e.update(glyph_sha256=sha(p.read_bytes()),ink_sha256=sha(native.read_bytes()),
                 archive=str(archive) if archive else None,archive_kind=kind,
                 profile=profiles[k],quad=quad,observations=decide(quad),notches=native_notches(g,src),
                 analysis_sha256=sha(Path(__file__).read_bytes()))
        (TARGET/f"evidence/{k}.json").write_text(json.dumps(e,ensure_ascii=False,separators=(",",":")))
    (TARGET/"profile.json").write_text(json.dumps(profiles,ensure_ascii=False,separators=(",",":")))
    print("全部",len(profiles),"重测",len(todo),Counter(t["name"] for group in profiles.values() for t in group))


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("--measure-only",action="store_true")
    if not ap.parse_args().measure_only:
        prepare()
    measure()
