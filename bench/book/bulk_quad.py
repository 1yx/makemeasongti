"""Independent four-panel measurements from a frozen manifest of saved glyphs.

Run in the production workspace after screen.mjs. Only the final Song paths
and medians, reference strokes, standard labels and two font masks are used.
A typeface outline without per-stroke traces cannot establish stroke order.
"""
import argparse
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from hashlib import sha256
import json
from pathlib import Path

import cv2
from engine.outlines import parse, shape
from engine.quad_audit import compare_shape, decide, kai_medians, measure_quad
from bench.book.independent import read, save
from bench.book.artifacts import file_key

cv2.setNumThreads(1)
REFERENCE = [("Make Me a Hanzi",Path("vendor/makemeahanzi/graphics.txt"))]
REFERENCE += [("AnimCJK/"+lang,Path(f"external/graphics{lang}.txt"))
              for lang in ("ZhHans","ZhHant","Ja","Ko")]


def digest(raw):
    return sha256(raw).hexdigest()


@lru_cache(maxsize=1)
def reference():
    rows=read("data/catalog.json")["characters"]
    patches=read("data/kai-patches.json")
    wanted=set(rows)
    refs={}
    for name,src in REFERENCE:
        with src.open("rb") as stream:
            for raw in stream:
                row=json.loads(raw)
                k=row["character"]
                if k not in wanted:
                    continue
                mmh=name==REFERENCE[0][0]
                lines=kai_medians(raw,row,patches) if mmh else row["medians"]
                # Do not select the least divergent match on the Song result.
                # Use MMH when available. For non-MMH records take the first
                # regional reference with the expected number of strokes.
                if k in refs and (refs[k][0]==REFERENCE[0][0] or
                                  len(refs[k][2])==rows[k]["count"] or
                                  len(lines)!=rows[k]["count"]):
                    continue
                refs[k]=(name,digest(raw.strip()),lines,mmh and k in patches)
    return rows,refs


@lru_cache(maxsize=1)
def version():
    h=sha256()
    for p in [Path(__file__),Path("engine/outlines.py"),Path("engine/quad_audit.py"),
              Path("data/catalog.json"),Path("data/kai-patches.json"),
              *[path for _,path in REFERENCE]]:
        with p.open("rb") as f:
            for piece in iter(lambda:f.read(1048576), b""):
                h.update(piece)
    return h.hexdigest()


def inspect(pair):
    k,filename=pair
    glyph=Path(filename).read_bytes()
    g=json.loads(glyph)
    masks=Path(f"masks/{file_key(k)}.json").read_bytes()
    bitmap=json.loads(masks)
    if g.get("char")!=k or len(g["strokes"])!=len(g["medians"]):
        raise ValueError(f"{k} 文件与清单或中线数量不符")
    labels,refs=reference()
    name,ident,lines,patched=refs.get(k,(None,None,None,False))
    polys=[shape(parse(path)) for path in g["strokes"]]
    seq=labels[k]["sequence"]
    stats=measure_quad(g,lines,bitmap["heiti"],polys,seq if len(seq)==len(polys) else ())
    if patched and lines is None:
        stats["kai_patch_mismatch"]=True
    issues=decide(stats)
    if stats.get("invalid"):
        kai=None
    else:
        kai=compare_shape(g["medians"],bitmap["kai"])
        if not kai:
            issues.append(dict(axis="structure",strokes=[],block=False,detail="缺少文楷结构对照"))
        else:
            kai["wenkai"]=kai.pop("heiti")
    return k,dict(sha256=digest(glyph),inspector=version(),masks=digest(masks),
                  reference=name,reference_sha256=ident,patched=patched,
                  measurement=stats,wenkai=kai,issues=issues)


def run(files,out,workers):
    out.mkdir(exist_ok=True,parents=True)
    todo=[]
    sources=Counter()
    axes=Counter()
    def collect(row):
        sources[row["reference"]]+=1
        axes.update(set(x["axis"] for x in row["issues"]))
    for k,f in files.items():
        target=out/(file_key(k)+".json")
        if target.is_file():
            record=read(target)
            if (record.get("inspector")==version() and
                record["sha256"]==digest(Path(f).read_bytes()) and
                record["masks"]==digest(Path(f"masks/{file_key(k)}.json").read_bytes())):
                collect(record)
                continue
        todo.append((k,f))
    print("待核对",len(todo),"/",len(files),flush=True)
    with ProcessPoolExecutor(max_workers=workers) as pool:
        for i,(k,record) in enumerate(pool.map(inspect,todo,chunksize=16),1):
            save(out/(file_key(k)+".json"),record)
            collect(record)
            if i%80==0:
                print(i,k,flush=True)
    print(sources,axes)


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("manifest",type=Path)
    cli.add_argument("out",type=Path)
    cli.add_argument("-j",type=int,default=1)
    opt=cli.parse_args()
    run(read(opt.manifest),opt.out,opt.j)
