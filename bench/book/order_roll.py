"""Read-only triage of completed glyph documents and isolated review edits.

Each batch is anchored to the final/done record. Neither this report nor its
annotations decide a production verdict. Rerun 'queue', 'scan', 'publish' to
collect further groups, inspect them and record new evidence.
"""
from argparse import ArgumentParser
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess

import cv2
import numpy as np
from shapely.geometry import LineString
from shapely.ops import unary_union

from engine.outlines import parse, shape

BOOK = Path("build/book_11062")
PRINTED = os.environ.get("SONGTI_ORDER_PRINT")=="1"
QUADRANT = os.environ.get("SONGTI_ORDER_QUAD")=="1"
OTHER = os.environ.get("SONGTI_ORDER_OTHER")=="1"
CROSS = OTHER or PRINTED or QUADRANT or os.environ.get("SONGTI_ORDER_CROSS")=="1"
ROOT = BOOK / ("order7" if OTHER else "order6" if PRINTED else "order5" if QUADRANT else "order4" if CROSS else "order3")
ORDER = ROOT / "queue.json"
FINAL = ROOT / "input" if CROSS else BOOK / "final"
SCALE = 100/1024
cv2.setNumThreads(1)


def read(path):
    return json.loads(Path(path).read_bytes())


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".writing")
    tmp.write_text(json.dumps(value,ensure_ascii=False,separators=(",",":"),allow_nan=False))
    tmp.replace(path)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def slot(n):
    return ROOT/f"batch{n:02d}"


def omit():
    if CROSS:
        return set()
    values = set(read(ROOT/"reserved.json"))
    for name in ("order2/records","review2/records","review3/records","review3/prior"):
        p = BOOK / (name+".json")
        if p.exists():
            values.update(read(p))
    p = BOOK/"review3/queue.json"
    if p.exists():
        values.update(read(p)["rows"])
    return values


def queue(limit):
    if CROSS:
        raise ValueError("独立交叉复核使用 order_cross.py 记录上游版本")
    skip = omit()
    groups = read(ORDER) if ORDER.exists() else []
    prior = set("".join(groups))
    complete = {p.stem for p in (FINAL/"done").glob("*.json")}
    expected = {p.stem for p in (BOOK/"first/glyphs").glob("*.json")}
    remaining = [k for k in (BOOK/"extra.txt").read_text().strip()
                 if k in complete and k not in skip and k not in prior]
    for j in range(0,len(remaining),limit):
        keys = remaining[j:j+limit]
        if len(keys)<limit and not expected <= complete:
            break
        groups.append("".join(keys))
    packed = "".join(groups)
    if len(packed) != len(set(packed)) or not set(packed)<=complete:
        raise ValueError("复核列表重复或含未定稿")
    save(ORDER,groups)
    info = dict(first=len(expected),complete=len(complete),reserved=len(skip&expected),
                overlap=sorted(set(packed)&skip),scheduled=len(packed),
                waiting=len(complete-skip-set(packed)),batches=list(map(len,groups)))
    save(ROOT/"queue-info.json", info)
    print(info,flush=True)


@lru_cache(maxsize=1)
def lookup():
    names=read(BOOK/"data/catalog.json")["characters"]
    inventory=read(BOOK/"input.json")
    other=read(BOOK/"order-reference.json")["codes"]
    vectors={}
    for path in (BOOK/("visible-standard" if PRINTED else "order2/vector-aligned")).glob("*.json"):
        vectors.update(read(path))
    if set(k for k,v in inventory.items() if v["official"]) != vectors.keys():
        raise ValueError("官方对照字表覆盖不全")
    return names,inventory,other,vectors


def encode(seq):
    return [np.array(l, dtype=float) for l in seq]


def find_kai(keys):
    wanted=set(keys)
    if PRINTED:
        return {}
    if QUADRANT:
        refs = read(ROOT/"input/references.json")
        return {k:refs[k] for k in wanted}
    result={}
    for lang in ("ZhHans","ZhHant","Ja","Ko"):
        p=BOOK/f"external/graphics{lang}.txt"
        with p.open() as f:
            for line in f:
                v=json.loads(line)
                k=v["character"]
                if k in wanted and k not in result and v.get("medians"):
                    result[k]=dict(source=lang, medians=v["medians"])
    return result


def coord(p):
    return [round(float(u),2) for u in p]


def stations(row):
    """Normalize frame coordinates and retain both bounding boxes and centers."""
    raw=np.array(row,dtype=float)
    lo=raw[:,2:4].min(axis=0)
    hi=raw[:,4:6].max(axis=0)
    extent=np.maximum(hi-lo, np.max(hi-lo)*.4)
    return (raw[:,:6]-np.tile(lo,3))/np.tile(extent,3)


def poly_marks(parts):
    return [[p.centroid.x, -p.centroid.y, p.bounds[0], -p.bounds[3], p.bounds[2], -p.bounds[1]]
            for p in parts]


def record_heiti(heiti, lines):
    if not heiti:
        return None
    decoded = cv2.imdecode(np.frombuffer(base64.b64decode(heiti), np.uint8),cv2.IMREAD_GRAYSCALE)
    if decoded is None or not np.any(decoded < 128):
        return None
    black=(decoded<128).astype(np.uint8)
    x,y,w,h=cv2.boundingRect(black)
    dist=cv2.distanceTransform(1-black,cv2.DIST_L2,5)
    points=np.vstack(lines)*[1,-1]
    lo=points.min(axis=0)
    size=np.maximum(points.max(axis=0)-lo,1)
    stats=[]
    for line in lines:
        p=np.rint((line*[1,-1]-lo)/size*[w-1,h-1]+[x,y]).astype(int)
        values=dist[p[:,1],p[:,0]]*100/160
        stats.append(round(float(np.max(values)),2))
    return dict(bbox=[x,y,w,h], max_distance=max(stats), max_stroke=stats.index(max(stats))+1)


def geometry(glyph, native, labels, standard, kai, heiti, code):
    parts=[shape(parse(v)) for v in glyph["strokes"]]
    lines=encode(glyph["medians"])
    if not (len(code)==len(parts)==len(lines)==len(labels)):
        raise ValueError("笔数不一致 "+glyph["char"])
    ink=shape(parse(native["path"]))
    visible=unary_union(parts)
    positions=stations(poly_marks(parts))
    target=stations(standard["marks"]) if standard else None
    kai_pos=None
    if kai and len(kai["medians"])==len(lines):
        refs=[np.array(ln,dtype=float)*[1,-1] for ln in kai["medians"]]
        if all(len(ln)>=2 for ln in refs):
            kai_pos=stations([[*ln.mean(axis=0),*ln.min(axis=0),*ln.max(axis=0)] for ln in refs])
    signals=defaultdict(list)
    def flag(i,name):
        signals[name].append(i)
    material=[]
    for i, (p,line,label,kind) in enumerate(zip(parts,lines,labels,code,strict=True),1):
        name=label[0]
        curve=LineString(line)
        ox=curve.difference(p).length*SCALE
        a,b,c,d=p.bounds
        x,y,X,Y=curve.bounds
        delta=line[-1]-line[0]
        dx,dy=delta
        gap=max(x-a,y-b,c-X,d-Y)
        hx=max(x-a,c-X)
        hy=max(y-b,d-Y)
        hd=curve.hausdorff_distance(p)
        excess=curve.length-np.linalg.norm(delta)
        rec=dict(stroke=i, name=name, component=label[1], start=coord(line[0]), end=coord(line[-1]),
                 bbox=coord(p.bounds), delta=coord(delta), line=round(curve.length*SCALE,2), outside=round(ox,3),
                 gap=round(gap*SCALE,2), far_edge=round(hd*SCALE,2), bend=round(excess*SCALE,2))
        if not p.is_valid or p.is_empty or ox>.22 or not curve.is_simple or curve.length < 8:
            flag(i,"中线")
        if p.geom_type!="Polygon" or any(r.envelope.area*SCALE**2 > 1 for r in p.interiors):
            flag(i,"轮廓")
        if ((kind=="1" and dx<0) or (kind=="2" and dy>0) or (kind=="3" and (dx>6 or dy>6))
            or (kind=="4" and dy>6) or (name=="捺" and dx<0)):
            flag(i,"方向")
        if name=="横" and (hx>54 or d-b>135 and abs(dy)<38 or abs(dy)>abs(dx)*.6):
            flag(i,"横轴")
        if name=="竖" and (hy>58 or c-a>122 or abs(dx)>abs(dy)*.5):
            flag(i,"竖轴")
        if ((name in ("横","竖") and excess>14) or (name in ("撇","平撇","点","平点","提") and excess>44)):
            flag(i,"绕行")
        if hd>98 or gap>110 or (gap>50 and max(c-a,d-b)>curve.length*1.68):
            flag(i,"漏段")
        if gap>65 and max(c-a,d-b)<gap*2.45:
            flag(i,"短线")
        if target is not None:
            z=target[i-1]; me=positions[i-1]
            distances=np.linalg.norm(positions[:,:2]-z[:2],axis=1)
            bbdist=np.max(np.abs(z[2:]-me[2:]))
            pos=float(distances[i-1]);best=int(distances.argmin())
            rec.update(location=round(pos,4),box_drift=round(float(bbdist),4),nearest=best+1)
            if pos>.16 or bbdist>.25 or best!=i-1 and pos>.085 and pos>distances[best]+.06:
                flag(i,"笔位")
            major=np.argsort(-np.abs(me[:2]-z[:2]))[0]
            if best!=i-1 and pos>.06 and abs(positions[best,major]-me[major])>.05:
                cross=(positions[best,major]-me[major])*(target[best,major]-z[major])
                if cross<0 and code[i-1]==code[best]:
                    flag(i,"同类换位")
        if kai_pos is not None:
            kdist=float(np.linalg.norm(kai_pos[i-1,:2]-positions[i-1,:2]))
            rec["kai_delta"]=round(kdist,4)
            if kdist>.22:
                flag(i,"楷体差异")
        material.append(rec)
    return dict(native=native["hash"], outline_missing=round(ink.difference(visible).area*SCALE**2,5),
                outline_extra=round(visible.difference(ink).area*SCALE**2,5),
                heiti=record_heiti(heiti, lines), kai=kai["source"] if kai else None,
                kai_count=len(kai["medians"]) if kai else None,
                code=code, page=standard["page"] if standard else None, signals=dict(signals), strokes=material)


def inspect(item):
    k,kai,heiti,version=item
    names,inventory,other,vectors=lookup()
    native=read(BOOK/f"data/font-inputs/{ord(k):x}.json")
    path=FINAL/f"glyphs/{k}.json"
    source=digest(path)
    stamp=FINAL/("versions" if CROSS else "done")/(k+".json")
    if source!=read(stamp)["sha256"]:
        raise ValueError("定稿指纹不符 "+k)
    if version:
        path=ROOT/f"glyphs/{k}.json"
    g=read(path)
    if g["char"]!=k:
        raise ValueError("字名不一致 "+k)
    seq=names[k]["sequence"]
    code=inventory[k]["official"] or other[k]
    if OTHER and names[k]["code"]!=code:
        # When the catalog order disagrees with the two source codes, its
        # per-index pointers would falsely name real strokes and neighbors.
        # Keep measured paths and record only the documented broad classes.
        broad={"1":"横类","2":"竖类","3":"撇类","4":"点捺类","5":"折类"}
        seq=[[broad[x],"",0]for x in code]
    result=geometry(g,native,seq,vectors.get(k),kai,heiti,code)
    result.update(sha256=source, draft_sha256=digest(path),catalog_code=names[k]["code"])
    return k,result


def scan(batches,jobs):
    groups=read(ORDER)
    wanted="".join(groups[n-1] for n in batches)
    refs=find_kai(wanted)
    with ProcessPoolExecutor(max_workers=jobs) as pool:
        for n in batches:
            keys=groups[n-1]
            batch=slot(n)
            batch.mkdir(parents=True,exist_ok=True)
            hei=batch/"heiti.json"
            if not hei.exists():
                save(hei,json.loads(subprocess.check_output(["node","engine/heiti.mjs",keys])))
            masks=read(hei)
            save(batch/"kai.json",{k:refs[k] for k in keys if k in refs})
            data=dict(pool.map(inspect,[(k,refs.get(k),masks.get(k),False) for k in keys],chunksize=6))
            save(batch/"evidence.json",data)
            signal=Counter(sig for rec in data.values() for sig in rec["signals"])
            print(n,len(data),sum(bool(v["signals"])for v in data.values()),dict(signal),
                  len(masks),sum(v["kai"]is not None for v in data.values()),flush=True)


def main():
    parser=ArgumentParser(description=__doc__)
    parser.add_argument("action",choices=("queue","scan"))
    parser.add_argument("--batches",type=int,nargs="+")
    parser.add_argument("--jobs",type=int,default=2)
    parser.add_argument("--size",type=int,default=300)
    args=parser.parse_args()
    if args.action=="queue":
        queue(args.size)
    else:
        scan(args.batches,args.jobs)


if __name__=="__main__":
    main()
