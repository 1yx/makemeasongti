"""Independent diagnostics for the rolling queue of additional finalised glyphs."""
from pathlib import Path
import argparse
import json
import subprocess

import cv2
from shapely.geometry import LineString

from bench.book.review_evidence import ROOT, read, sha, assess, poly
from bench.book.review_reference import native_notches
from bench.book.review_board import miniature
from bench.book.review_standard import crop
from engine.quad_audit import measure_quad, compare_lines, decide, references

TARGET=ROOT/"review4"
SOURCE=ROOT/"solid"
EDITS=Path(__file__).with_name("review_solid_edits.json")
NOTES=Path(__file__).with_name("review_solid_notes.json")


def ready():
    keys="".join((ROOT/"batches/solid.txt").read_text().split())
    for k in keys:
        p=SOURCE/f"glyphs/{k}.json"
        qa=SOURCE/f"detail/{k}-qa.json"
        if not p.exists() or not qa.exists():
            continue
        raw=p.read_bytes()
        verdict=read(qa)
        if "quad_checks" not in verdict or verdict["verdict"]["glyph_sha256"]!=sha(raw):
            continue
        yield k,(p,qa)


def auxiliary(keys):
    out={k:{} for k in keys}
    for f in sorted((ROOT/"external").glob("graphics*.txt")):
        with f.open() as src:
            for line in src:
                entry=json.loads(line)
                k=entry["character"]
                if k in out:
                    out[k][f.stem]=entry["medians"]
    return out


def candidate(k,source,edits,catalog):
    raw=source.read_bytes()
    g=json.loads(raw)
    if not len(catalog[k]["sequence"])==len(g["medians"])==len(g["strokes"]) or g["char"]!=k:
        raise ValueError(f"{k} 字头与笔数冲突")
    if k in edits:
        note=edits[k]
        if sha(raw)!=note["base_sha256"]:
            raise ValueError(f"{k} 底稿已变化")
        for key,item in note["changes"].items():
            i=int(key)-1
            if not 0<=i<len(g["strokes"]):
                raise ValueError(f"{k} 笔号异常")
            g["strokes"][i],g["medians"][i]=item["path"],item["median"]
        raw=json.dumps(g,ensure_ascii=False,separators=(",",":")).encode()
    return raw


def prepare(rows,edits,catalog,target=TARGET):
    for folder in ("glyphs","evidence","official"):
        (target/folder).mkdir(exist_ok=True,parents=True)
    n=0
    for k,(source,qa) in rows.items():
        raw=candidate(k,source,edits,catalog)
        p=target/f"glyphs/{k}.json"
        if not p.exists() or p.read_bytes()!=raw:
            tmp=p.with_suffix(".tmp")
            tmp.write_bytes(raw)
            tmp.replace(p)
            n+=1
    print("具备完整底稿及匹配的原始检查",len(rows),"本次落盘",n,flush=True)


def official(rows,target=TARGET):
    folder=target/"official"
    table=folder/"pages.json"
    pages=read(table) if table.exists() else {}
    index={k:v for f in (ROOT/"standard").glob("*.json") for k,v in read(f).items() if k in rows}
    keys=list(read(ROOT/"input.json"))
    doc=(ROOT/"official.html").read_text().split("<page ")[1:]
    for k in rows:
        if k not in index or k in pages:
            continue
        pages[k]=crop(k,index[k]["page"],doc,keys.index(k)+1,folder)
    table.write_text(json.dumps(pages,ensure_ascii=False))
    print("规范来源",len(pages),flush=True)


def measure(rows,catalog,target=TARGET):
    cv2.setNumThreads(1)
    todo=[]
    for k in rows:
        p=target/f"glyphs/{k}.json"
        src=ROOT/f"data/font-inputs/{ord(k):x}.json"
        dest=target/f"evidence/{k}.json"
        if dest.exists():
            e=read(dest)
            if e["glyph_sha256"]==sha(p.read_bytes()) and e["ink_sha256"]==sha(src.read_bytes()):
                continue
        todo.append(k)
    print("重测",len(todo),flush=True)
    if not todo:
        return
    aux=auxiliary(todo)
    kai,heiti=references("".join(todo))
    for k in todo:
        p=target/f"glyphs/{k}.json"
        src=ROOT/f"data/font-inputs/{ord(k):x}.json"
        g=read(p)
        original=read(src)["path"]
        ink=poly(original)
        outline=[poly(x) for x in g["strokes"]]
        e=assess(g,ink)
        quad=measure_quad(g,kai.get(k),heiti.get(k),outline,catalog[k]["sequence"])
        comparisons={}
        for ref,m in aux[k].items():
            comparisons[ref]=dict(count=len(m),pairs=compare_lines(g["medians"],m)
                                 if len(m)==len(g["medians"]) and all(len(x)>=2 for x in m) else [])
        for t,m,part in zip(e["checks"],g["medians"],outline,strict=True):
            line=LineString(m)
            bounds=part.bounds
            t["ends"]=[[round(x,2),round(y,2)] for x,y in (m[0],m[-1])]
            t["extents"]=[round(abs(a-b),2) for a,b in zip(bounds,line.bounds)]
        e.update(glyph_sha256=sha(p.read_bytes()),ink_sha256=sha(src.read_bytes()),quad=quad,
                 auxiliary=comparisons,observations=decide(quad),notches=native_notches(g,original))
        (target/f"evidence/{k}.json").write_text(json.dumps(e,ensure_ascii=False,separators=(",",":")))


def boards(rows,edits):
    full=[]
    subset=[]
    for k,(p,qa) in rows.items():
        g=read(TARGET/f"glyphs/{k}.json")
        all_ids=list(range(1,len(g["strokes"])+1))
        focus=set(read(qa)["verdict"]["suspect_strokes"])
        focus.update(int(v) for v in edits.get(k,{}).get("changes",{}))
        src=TARGET/f"evidence/{k}.json"
        if src.exists():
            e=read(src)
            focus.update(x["stroke"] for x in e["checks"] if x["outside"] or x["self_cross"] or
                         x["comp"]>1 or x["holes"] or max(x["extents"])>115)
        full.append((k,g,all_ids,"全笔"))
        subset.append((k,g,sorted(focus) or all_ids,"疑笔"))
    miniature(full,"all",TARGET)
    miniature(subset,"focus",TARGET)
    (TARGET/"boards.json").write_text(json.dumps([k for k,g,ids,label in full],ensure_ascii=False))


def run():
    ap=argparse.ArgumentParser()
    for flag in ("draw","measure","official","canvas"):
        ap.add_argument("--"+flag,action="store_true")
    args=ap.parse_args()
    rows=dict(ready())
    catalog=read(ROOT/"data/catalog.json")["characters"]
    edits=read(EDITS) if EDITS.is_file() else {}
    prepare(rows,edits,catalog)
    if args.official:
        official(rows)
    if args.measure:
        measure(rows,catalog)
    if args.draw:
        boards(rows,edits)
    if args.canvas:
        subprocess.run(["node","bench/book/review_canvas.mjs","--solid"],check=True)


if __name__=="__main__":
    run()
