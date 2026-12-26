"""Independent comparison of a submitted glyph to GlyphWiki KAGE axes.

KAGE drawing order is descriptive, not normative. Match it to the published
stroke code before using it to corroborate position or motion. No shape of
the current Song cut is used to choose, group, flip, or permute the segments.
Unmatched strokes stay unverified; all ordering differences are retained.
"""
import argparse
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from hashlib import sha256
import json
from functools import lru_cache
from pathlib import Path
import math

from bench.book.artifacts import file_key
from bench.book.independent import read,save
from engine.quad_audit import compare_lines


def direction(line):
    return tuple(b-a for a,b in zip(line[0],line[-1]))


def segment_kind(stroke):
    kind,head,tail,axis=stroke
    x,y=direction(axis)
    if kind in (3,4,12):
        return "5"
    if head%100==7 and tail%100==8:
        return "4"
    if x>0 and abs(y)<x*.28:
        return "1"
    if kind==1 and y<0 and abs(x)<abs(y)*.40:
        return "2"
    if x>0 and y>0:
        return "1"
    if x<0:
        return "3"
    return "4"


def link(left,right):
    t,h,l,a=left
    u,j,r,b=right
    x,y=direction(a)
    dx,dy=direction(b)
    gap=math.dist(a[-1],b[0])
    # Consecutive strokes joined at a corner. KAGE type 22 has a horizontal
    # rail leading in. The outer vertical at type 13 may turn along a base.
    if gap<=10 and ((l%100==2 and j%100 in (22,27)) or
                    (l%100==13 and j%100 in (2,0,32))):
        return "corner"
    # A leftward sweep continuing as a new rightward leg.
    if (gap<=38 and t in (1,2,7) and l%100 in (7,32) and
            j%100 in (0,7) and x<0 and y<0 and dx>0 and
            (l%100==7 or (dx>35 and dy<0 and r%100==8))):
        return "turn"
    # A Ming-style rising stroke is sometimes drawn as a serif plus the
    # rising axis. Do not connect the two axes with an invented pen motion.
    if (t==u==2 and h%100==7 and l%100==8 and j%100 in (12,32)
            and r%100==7 and x>0 and y<0 and dx>0 and dy>0
            and a[0][0]<=b[0][0]<=a[-1][0]+12 and a[-1][1]<=b[0][1]<=a[0][1]
            and dy>max(abs(y),dx) and gap<250):
        return "serif"
    return None


def group(primitives):
    groups=[]
    for stroke in primitives:
        relation=link(groups[-1][-1],stroke) if groups else None
        if relation:
            groups[-1].append(stroke)
        else:
            groups.append([stroke])
    return groups


def axis(block):
    if len(block)==1:
        return segment_kind(block[0]),block[0][-1]
    if len(block)==2 and link(*block)=="serif":
        return "1",block[1][-1]
    path=[]
    for piece in block:
        line=piece[-1]
        path.extend(line[1:] if path and path[-1]==line[0] else line)
    return "5",path


def encoding(record):
    blocks=group(record["segments"])
    code,lines=zip(*(axis(block) for block in blocks))
    return "".join(code),lines,[len(g)for g in blocks]


@lru_cache(maxsize=1)
def data():
    source=read("external/kage/segments.json")
    inventory=read("input.json")
    codes=read("order-reference.json")["codes"]
    return source["rows"],{k:v["official"] or codes[k]for k,v in inventory.items()}


def measure(glyph,template,code):
    classes,lines,counts=encoding(template)
    result=dict(glyph=template["key"],segments=counts,classes=classes,
                expected=code,order_consistent=classes==code,paired=False)
    if len(lines)!=len(glyph["medians"]) or len(code)!=len(lines):
        return result
    pairs=compare_lines(glyph["medians"],lines)
    result["pairs"]=pairs
    result["paired"]=bool(pairs)
    result["permuted"]=[p["stroke"]for p in pairs if p.get("ref")!=p["stroke"]]
    result["reversed"]=[p["stroke"]for p in pairs if p.get("cos",1)<0 and
                        p["reverse"]+.005<p["forward"]]
    result["unclear"]=[p["stroke"]for p in pairs if p.get("ref") and
                       (p["forward"]>.22 or p["reverse"]<=p["forward"] or p["cos"]<.4)]
    return result


@lru_cache(maxsize=1)
def stamp():
    h=sha256()
    for f in [Path(__file__),Path("engine/quad_audit.py"),Path("input.json"),
              Path("order-reference.json"),Path("external/kage/segments.json")]:
        h.update(f.read_bytes())
    return h.hexdigest()


def check(pair):
    k,path=pair
    out=Path("kage-check")/(file_key(k)+".json")
    raw=Path(path).read_bytes()
    h=sha256(raw).hexdigest()
    old=read(out) if out.exists() else {}
    if old.get("sha256")==h and old.get("version")==stamp():
        row=old
    else:
        glyph=json.loads(raw)
        if glyph["char"]!=k:
            raise ValueError("码位与文件不一致 "+k)
        src,codes=data()
        row=measure(glyph,src[k],codes[k])
        row.update(sha256=h,version=stamp())
        save(out,row)
    return k, (row["paired"],row["order_consistent"],row["paired"] and not (
        row.get("permuted") or row.get("reversed")),row["paired"] and not
        row.get("unclear") and not row.get("permuted") and row["order_consistent"])


def main():
    cli=argparse.ArgumentParser()
    cli.add_argument("manifest",type=Path)
    cli.add_argument("-j",type=int,default=2)
    opt=cli.parse_args()
    Path("kage-check").mkdir(exist_ok=True)
    files=read(opt.manifest)
    counts=Counter()
    with ProcessPoolExecutor(max_workers=opt.j) as pool:
        for i,(k,items) in enumerate(pool.map(check,files.items(),chunksize=40),1):
            counts.update(x for x,ok in zip(("same_count","classes","aligned","unambiguous"),items) if ok)
            if i%500==0:
                print(i,k,flush=True)
    print(counts,flush=True)


if __name__=="__main__":
    main()
