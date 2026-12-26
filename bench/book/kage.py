"""Extract external GlyphWiki pen segments as evidence, never as Song guides.

KAGE source order need not be pedagogical stroke order. Keep primitive
boundaries, style codes, unsupported operations and file provenance. An
unknown operation, unavailable pinned component or cycle stops that glyph.
"""
import argparse
from collections import Counter
from functools import lru_cache
from hashlib import sha256
import json
from math import floor
from pathlib import Path

from bench.book.independent import read,save


def digest(path):
    h=sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda:f.read(2**20),b""):
            h.update(chunk)
    return h.hexdigest()


def records(path,wanted=None):
    names=None if wanted is None else {s.replace("@","\\@").encode() for s in wanted}
    with path.open("rb") as stream:
        next(stream)
        next(stream)
        for line in stream:
            key,sep,rest=line.partition(b"|")
            key=key.strip()
            if not sep or (names is not None and key not in names):
                continue
            value=rest.partition(b"|")[-1].strip()
            yield key.decode().replace("\\@","@"),value.decode().replace("\\@","@")


def components(code):
    for row in code.split("$"):
        a=row.split(":")
        if a[0]=="99" and len(a)>7:
            yield a[7]


def subset(folder,keys,archive):
    newest=folder/"dump_newest_only.txt"
    full=folder/"dump_all_versions.txt"
    db=dict(records(newest))
    targets={}
    for k in keys:
        base=f"u{ord(k):x}"
        key=next((name for name in (base+"-g",base) if name in db),None)
        if key:
            targets[k]=key
    work=set(targets.values())
    kept={}
    unknown=set()
    while work:
        held=set()
        while work:
            name=work.pop()
            if name in kept or name in unknown:
                continue
            if name not in db:
                if "@" in name:
                    held.add(name)
                else:
                    unknown.add(name)
                continue
            code=db[name]
            kept[name]=code
            work.update(components(code))
        if held:
            print("固定版本的部件",len(held),flush=True)
            prior=dict(records(full,held))
            unknown.update(held-prior.keys())
            db.update(prior)
            work.update(prior)
    out=dict(url="https://glyphwiki.org/dump.tar.gz",archive=archive,targets=targets,
             missing=sorted(unknown),source={k:kept[k] for k in sorted(kept)})
    print("目标和引用",len(targets),len(kept),len(unknown),flush=True)
    save(folder/"subset.json",out)
    return out


def map_axis(value,low,high,src,dst):
    """Piecewise-linear pinning in component coordinates, before scaling."""
    if src==dst:
        return floor(value)
    anchor=low if value<src+100 else high
    length=src+100-anchor
    if length==0:
        return value
    return floor(anchor+(value-anchor)*(dst+100-anchor)/length)


def project(shape,op):
    a=list(op)+["0"]*max(0,11-len(op))
    x1,y1,x2,y2=map(int,a[3:7])
    dx,dy=int(a[1]),int(a[2])
    sx=sy=0
    if dx>100:
        sx,sy=int(a[9]),int(a[10])
        dx-=200
    spanx,spany=x2-x1,y2-y1
    if dx or dy:
        points=[p for *_,pts in shape for p in pts]
        x,y=zip(*points)
        xs,ys=(min(x),max(x)),(min(y),max(y))
    def xy(p):
        x,y=p
        if dx or dy:
            x=map_axis(x,*xs,sx,dx)
            y=map_axis(y,*ys,sy,dy)
        return x1+spanx*x/200,y1+spany*y/200
    return [(kind,head,tail,tuple(map(xy,pts))) for kind,head,tail,pts in shape]


def expand(db):
    sizes={1:2,2:3,3:3,4:3,6:4,7:4,12:4}
    busy=set()

    @lru_cache(maxsize=None)
    def unpack(key):
        if key in busy or len(busy)>40:
            raise ValueError("cycle")
        busy.add(key)
        try:
            result=[]
            for line in db[key].split("$"):
                a=line.split(":")
                if not a[0]:
                    continue
                op=int(a[0])
                if op==99:
                    result.extend(project(unpack(a[7]),a))
                    continue
                kind=op%100
                if kind==0 and a[1]=="0":
                    continue
                if kind not in sizes:
                    raise ValueError("unsupported "+a[0])
                pts=tuple((int(a[3+j*2]),int(a[4+j*2])) for j in range(sizes[kind]))
                if len(set(pts))<2:
                    raise ValueError("degenerate")
                result.append((kind,int(a[1]),int(a[2]),pts))
            if not result:
                raise ValueError("empty")
            return tuple(result)
        finally:
            busy.remove(key)
    return unpack


def sample(kind,points):
    if kind in (1,3,4):
        return points
    def bezier(pts):
        curve=[]
        for step in range(9):
            t=step/8
            layer=list(pts)
            while len(layer)>1:
                layer=[(a*(1-t)+x*t,b*(1-t)+y*t)
                       for (a,b),(x,y) in zip(layer,layer[1:])]
            curve.append(layer[0])
        return curve
    if kind==7:
        return [points[0],*bezier(points[1:])]
    if kind==12:
        return [*bezier(points[:3]),points[-1]]
    return bezier(points)


def run(path):
    archive=digest(path/"dump.tar.gz")
    found=read(path/"subset.json") if (path/"subset.json").is_file() else {}
    inventory=read("input.json")
    if found.get("archive")!=archive:
        found=subset(path,inventory,archive)
    unpack=expand(found["source"])
    rows={}
    thin=Counter()
    errors=Counter()
    names=read("order-reference.json")["codes"]
    for k,name in found["targets"].items():
        try:
            raw=unpack(name)
        except (KeyError,IndexError,ValueError) as e:
            errors[str(e)]+=1
            continue
        code=inventory[k]["official"] or names[k]
        row=[]
        for kind,head,tail,pts in raw:
            line=sample(kind,pts)
            row.append([kind,head,tail,[[round(float(x)*5.12,2),round(900-float(y)*5.12,2)]
                                      for x,y in line]])
        rows[k]=dict(key=name,segments=row)
        thin[len(row)-len(code)]+=1
    save(path/"segments.json",dict(url=found["url"],archive=archive,rows=rows))
    print("展开",len(rows),"解析失败",sum(errors.values()),errors.most_common(5))
    print("笔段数差",thin.most_common(13))


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--folder",default="external/kage",type=Path)
    run(parser.parse_args().folder)
