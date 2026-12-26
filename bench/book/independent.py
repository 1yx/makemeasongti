"""Independent inspection of serialized glyphs at the 100 px display size.

No generation-time classes, candidates, QA scores or acceptance decisions are
inputs. A short list of measured warnings is diagnostic, not a human signature.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache

import cv2
import numpy as np
from shapely.geometry import LineString, Point
from engine.outlines import parse, shape
from bench.book.artifacts import file_key

cv2.setNumThreads(1)
SCALE=100/1024
PRINTED=Path("order2/vector-aligned")


@lru_cache(maxsize=1)
def inspection_version():
    h=hashlib.sha256()
    for path in [Path(__file__),Path("engine/outlines.py"),Path("input.json"),
                 Path("order-reference.json"),*sorted(PRINTED.glob("*.json"))]:
        h.update(path.read_bytes())
    return h.hexdigest()


def read(file):
    return json.loads(Path(file).read_bytes())


def save(file, data):
    file=Path(file)
    tmp=file.with_suffix(".writing")
    tmp.write_text(json.dumps(data,ensure_ascii=False,separators=(",",":"),allow_nan=False))
    tmp.replace(file)


@lru_cache(maxsize=1)
def sources():
    inventory=read("input.json")
    ref=read("order-reference.json")["codes"]
    table={}
    for p in PRINTED.glob("*.json"):
        table.update(read(p))
    if (set(table)!={k for k,r in inventory.items() if r["official"]}
            or any(len(r["marks"])!=len(inventory[k]["official"]) or not all(r["marks"])
                   for k,r in table.items())):
        raise ValueError("规范矢量位置未完整提取或笔数不符")
    return inventory,ref,table


def paint(path):
    # Independent 8x supersampling of the actual silhouette. Only full pixel
    # defects at the intended display scale are escalated by this test.
    for loop in path.split("M")[1:]:
        pts=[]
        for op,args in re.findall("([LQC])([^LQCZ]*)","L"+loop):
            values=np.fromstring(args.strip().replace(","," "),sep=" ").reshape(-1,2)
            if op=="L":
                pts.extend(values)
            else:
                a=pts[-1]
                t=np.arange(1,13)[:,None]/12
                u=1-t
                if op=="Q":
                    pts.extend(a*u*u+2*values[0]*u*t+values[1]*t*t)
                else:
                    pts.extend(a*u**3+3*values[0]*u*u*t+3*values[1]*u*t*t+values[2]*t**3)
        if len(pts)>2:
            yield np.rint((np.array(pts)*[1,-1]+[0,900])*SCALE*8*16).astype(np.int32)


def mask(paths):
    canvas=np.zeros((800,800),np.uint8)
    for s in paths:
        loops=list(paint(s))
        if loops:
            cv2.fillPoly(canvas,loops,255,shift=4)
    return cv2.resize(canvas,(100,100),interpolation=cv2.INTER_AREA).astype(np.int16)


def align(descriptors):
    # Unit-square comparison, without fitting or permuting individual strokes.
    arr=np.array(descriptors,dtype=float)
    lo,hi=arr[:,2:4].min(axis=0),arr[:,4:6].max(axis=0)
    span=np.maximum(hi-lo,max(hi-lo)*.3)
    return (arr[:,:6]-np.tile(lo,3))/np.tile(np.maximum(span,1),3)


def printed(g, marks):
    if any(not r for r in marks) or len(marks)!=len(g):
        return None
    a=align(marks)
    b=align(g)
    diff=np.abs(a[:,None,:]-b[None,:,:])
    loss=np.linalg.norm(diff[:,:,:2],axis=2)+.3*np.linalg.norm(diff[:,:,2:],axis=2)
    out=[]
    for i,row in enumerate(loss):
        j=int(row.argmin())
        if i!=j and row[i]>.18 and row[i]-row[j]>.1:
            out.append([i+1,j+1,round(float(row[i]),3),round(float(row[j]),3)])
        elif row[i]>.33:
            out.append([i+1,0,round(float(row[i]),3)])
    return out


def edge_break(poly,curve):
    """Measure a sharp interior spike using the finished stroke boundary.

    For a long, smooth stroke, a small triangle missing from a neighbour
    appears as an abrupt peak on one side even with perfect composite ink.
    End serifs and the tapered tip are excluded by arc length. This test
    only sees a single filled stroke and its own written trajectory.
    """
    if poly.geom_type!="Polygon" or curve.length*SCALE < 19:
        return None
    ring=np.asarray(poly.exterior.coords)
    lengths=np.r_[0,np.cumsum(np.linalg.norm(np.diff(ring,axis=0),axis=1))]
    def at(offset):
        t=(lengths[:-1]+offset)%lengths[-1]
        return np.column_stack([np.interp(t,lengths,v) for v in ring.T])
    mid=ring[:-1]
    previous,following=at(-18),at(18)
    a,b=mid-previous,following-mid
    sharp=(a*b).sum(axis=1)<.30*np.linalg.norm(a,axis=1)*np.linalg.norm(b,axis=1)
    peaks=[]
    for idx in np.where(sharp)[0]:
        p=Point(mid[idx])
        pos=curve.project(p)
        if min(pos,curve.length-pos)<max(64,.15*curve.length):
            continue
        h=p.distance(curve)
        prominence=h-max(curve.distance(Point(previous[idx])),
                         curve.distance(Point(following[idx])))
        if prominence>8 and h>22:
            peaks.append([round(prominence*SCALE,2),round(p.x,2),round(p.y,2)])
    return max(peaks) if peaks else None


def inspect(k, path):
    raw=path.read_bytes()
    g=json.loads(raw)
    inventory,ref,table=sources()
    code=inventory[k]["official"] or ref[k]
    font=Path(f"data/font-inputs/{ord(k):x}.json").read_bytes()
    record=dict(sha256=hashlib.sha256(raw).hexdigest(),count=len(g["strokes"]),
                inspector=inspection_version(),font_sha256=hashlib.sha256(font).hexdigest(),
                ref="GF0023" if inventory[k]["official"] else "order.tsv",
                issues=[])
    issues=record["issues"]
    def warn(reason,i,*evidence):
        issues.append([reason,i,*evidence])
    if g["char"]!=k or record["count"]!=len(code) or len(g["medians"])!=len(code):
        warn("字或笔数不符",0,len(code))
        return record
    ink=json.loads(font)["path"]
    delta=mask([ink])-mask(g["strokes"])
    missing=int(np.sum(delta>=160))
    excess=int(np.sum(delta<=-160))
    record["pixels"]=[missing,excess]
    if missing or excess:
        warn("显示缺墨或溢出",0,missing,excess)
    desc=[]
    lines=[]
    polys=[]
    for i,(s,line,kind) in enumerate(zip(g["strokes"],g["medians"],code),1):
        if not s or len(line)<2 or not np.isfinite(line).all():
            warn("空笔或缺中线",i)
            return record
        poly=shape(parse(s))
        if poly.is_empty or not poly.is_valid:
            warn("无效笔缘",i)
            return record
        x1,y1,x2,y2=poly.bounds
        p=poly.centroid
        desc.append([p.x,-p.y,x1,-y2,x2,-y1])
        if poly.geom_type!="Polygon":
            parts=sorted([p.area*SCALE**2 for p in poly.geoms],reverse=True)
            if len(parts)>1 and parts[1]>=.7:
                warn("分离轮廓",i,round(parts[1],2))
        elif any(abs(r.envelope.area)*SCALE**2>1 for r in poly.interiors):
            warn("笔内孔洞",i)
        curve=LineString(line)
        lines.append(curve)
        polys.append(poly)
        if curve.length*SCALE<.75:
            warn("中线退化",i)
            continue
        if not curve.is_simple:
            warn("中线回折交叉",i)
        if kind=="3":
            spike=edge_break(poly,curve)
            if spike:
                warn("撇中段笔缘突变",i,*spike)
        outside=curve.difference(poly.buffer(.35/SCALE)).length*SCALE if not poly.covers(curve) else 0
        if outside>.65:
            warn("中线越界",i,round(outside,2))
        x,y=np.subtract(line[-1],line[0])*SCALE
        if ((kind=="1" and x<-.6) or (kind=="2" and y>.6)
            or (kind=="3" and (x>1.2 or y>1.2)) or (kind=="4" and y>1.5)):
            warn("方向与笔类冲突",i,round(float(x),2),round(float(y),2))
        if (kind=="1" and abs(y)>max(4,abs(x)*1.25)) or (kind=="2" and abs(x)>max(4,abs(y)*1.25)):
            warn("笔轴与笔类冲突",i)
        # The whole long dimension must be represented by an actual sweep.
        a,b,c,d=curve.bounds
        span=max(x2-x1,y2-y1)*SCALE
        gap=max(a-x1,b-y1,x2-c,y2-d)*SCALE
        if gap>max(7,.38*span) or (span>10 and curve.length*SCALE<.53*span):
            warn("中线漏段",i,round(gap,2))
    if k in table:
        record["page"]=table[k]["page"]
        flagged=printed(desc,table[k]["marks"])
        if flagged is None:
            warn("规范图不全",0)
        else:
            for item in flagged:
                warn("规范笔位",*item)
    elif inventory[k]["official"]:
        warn("无规范图",0)
    for i,poly in enumerate(polys):
        for j in range(i):
            if not poly.intersects(polys[j]):
                continue
            area=poly.intersection(polys[j]).area
            if area>.58*min(poly.area,polys[j].area) and area*SCALE**2>3:
                warn("大面积重复归属",i+1,j+1,round(area*SCALE**2,1))
            # Shared long runs of the two center lines imply double playback.
            if area*SCALE**2>12 and lines[i].intersection(lines[j].buffer(1/SCALE)).length*SCALE>6:
                warn("中线共走",i+1,j+1)
    return record


def task(pair):
    k,filename=pair
    try:
        return k,inspect(k,Path(filename))
    except Exception as e:
        return k,dict(issues=[["执行异常",0,str(e)]])


def run(files, folder, workers=1):
    folder.mkdir(exist_ok=True,parents=True)
    todo=[]
    stats=Counter()
    completed=0
    for k,f in files.items():
        p=folder/f"{file_key(k)}.json"
        if p.exists():
            rec=read(p)
            if (rec.get("inspector")==inspection_version()
                    and rec.get("sha256")==hashlib.sha256(Path(f).read_bytes()).hexdigest()
                    and rec.get("font_sha256")==hashlib.sha256(
                        Path(f"data/font-inputs/{ord(k):x}.json").read_bytes()).hexdigest()):
                completed+=1
                stats.update({x[0] for x in rec["issues"]})
                continue
        todo.append((k,str(f)))
    def progress():
        state=dict(checked=completed,planned=len(files),counts=stats)
        save(folder.parent/(folder.name+"-summary.json"),state)
    progress()
    with ProcessPoolExecutor(workers) as pool:
        for k,rec in pool.map(task,todo,chunksize=12):
            save(folder/f"{file_key(k)}.json",rec)
            completed+=1
            stats.update({x[0] for x in rec["issues"]})
            if completed%40==0:
                progress()
                print(completed,k,flush=True)
    progress()
    print(stats)


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("files",type=Path)
    ap.add_argument("folder",type=Path)
    ap.add_argument("-j",type=int,default=1)
    args=ap.parse_args()
    run(read(args.files),args.folder,args.j)
