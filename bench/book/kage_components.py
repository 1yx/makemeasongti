"""An external, regional KAGE reading constructed without any submitted glyph.

Use the Chinese form of components in the GlyphWiki reference. Resolve
the order of separate slots spatially, and calibrate coincident pen classes
against the public printed table for that component wherever possible.
The result is frozen before the book is opened for comparison.
"""
from collections import Counter,defaultdict
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
import math
import re
import numpy as np

from bench.book.independent import read,save
from bench.book.kage import expand,project,sample,digest
from bench.book.kage_check import direction
from bench.book.kage_order import split,join,stable,on_paper,ends

ROOT=Path("external/kage")


def symbol(key):
    m=re.fullmatch(r"u([a-f0-9]{4,6})(?:[-@].*)?",key)
    if m and int(m[1],16)<=0x10ffff:
        return chr(int(m[1],16))


def flatten(record):
    return [[a,b,c,[[round(x*5.12,2),round(900-y*5.12,2)] for x,y in sample(a,d)]]
            for a,b,c,d in record]


def box_center(segs):
    points=[p for a,b,c,points in segs for p in points]
    return tuple((max(axis)+min(axis))/2 for axis in zip(*points))


def spatial(nodes,ids,expected):
    """Separate children from the font draw order, never by Song locations."""
    n=len(nodes)
    if n<2 or not ids or any(not r["key"] for r in nodes):
        return nodes
    op=ids[0]
    if op in ("⿰","⿲","⿱","⿳"):
        axis=0 if op in ("⿰","⿲") else 1
        centers=[box_center(r["raw"])[axis] for r in nodes]
        order=sorted(range(n),key=centers.__getitem__)
        if all(centers[b]-centers[a]>=20 for a,b in zip(order,order[1:])):
            return [nodes[i] for i in order]
    if op=="⿺" and n==2:
        # The enclosing pen can be first or last. Only reverse when a
        # complete and distinctive component code occurs at the end.
        for i,r in enumerate(nodes):
            code=r.get("declared")
            if (r["char"]==ids[1:2] and code and expected and len(code)<len(expected)
                    and expected.endswith(code) and not expected.startswith(code)):
                return [nodes[1-i],r]
    return nodes


def terminal_types(pieces):
    """Distinguish the bent hook, a straight vertical and a sweeping dot."""
    for r in pieces:
        t,h,l=r["mode"]
        x,y=direction(r["axis"])
        kind=None
        if len(r["parts"])>1:
            continue
        if t in (2,6) and l%100==4 and y<-30:
            kind="5"
        elif t==6 and h%100==7 and l%100==0 and x>120 and y<=0:
            kind="4"
        elif t==1 and l%100==4 and y<-40 and abs(x)<.36*abs(y):
            kind="2"
        if kind:
            r.update(primary=kind,allowed=kind)


def base_turn(pieces,count):
    """A frame wall and a distinct baseline need not be adjacent in KAGE."""
    if len(pieces)<=count:
        return pieces
    chosen={}
    for i,r in enumerate(pieces):
        t,h,l=r["mode"]
        x,y=direction(r["axis"])
        if t!=1 or l!=413 or not (y<-60 and abs(x)<abs(y)*.2):
            continue
        fits=[]
        for j,q in enumerate(pieces):
            a,b,c=q["mode"]
            dx,dy=direction(q["axis"])
            if not ((a==1 and b%100 in (0,2) and dx>40 and abs(dy)<12)
                    or (a==2 and b%100==32 and c%100==7 and dx>30 and dy>0)):
                continue
            gap=math.dist(ends(r)[1],ends(q)[0])
            if gap<=10:
                fits.append((j,gap))
        if len(fits)==1:
            chosen[i]=fits[0]
    if not chosen or len(pieces)-len(chosen)<count:
        return pieces
    destinations={b for b,_ in chosen.values()}
    if len(destinations)!=len(chosen) or destinations.intersection(chosen):
        return pieces
    out=[]
    for i,r in enumerate(pieces):
        if i in destinations:
            continue
        if i in chosen:
            j,gap=chosen[i]
            q=pieces[j]
            r=dict(mode=r["mode"],primary="5",allowed="5",join="竖壁与底边相接",
                   parts=r["parts"]+q["parts"],gap=round(gap,2),axis=r["axis"]+q["axis"])
        out.append(r)
    return out


def block_order(rows,code,paper):
    if not code:
        return rows,None
    rows=base_turn(join(rows,len(code)),len(code))
    if len(rows)!=len(code):
        return rows,None
    mapped=on_paper(rows,code,*paper) if paper else None
    if not mapped:
        mapped=stable(rows,code)
    if not mapped:
        return rows,None
    order,metadata=mapped
    mapped_rows=[dict(rows[i],primary=code[k]) for k,i in enumerate(order)]
    return mapped_rows,dict(permutation=[v+1 for v in order],**metadata)


def trace_node(name,records,unpack,variants,regions,codes,stack=()):
    """Build a tree of primitive spans under the original component affine maps."""
    if name in stack or len(stack)>40:
        raise ValueError("recursive component")
    k=symbol(name)
    lines=[line.split(":")for line in records[name].split("$")if line]
    refs=sum(a[0]=="99" for a in lines)
    code=codes.get(k)
    node=dict(key=name,char=k,declared=code,meta=[],children=[],raw=[])
    if not refs:
        node["raw"]=unpack(name)
        return node
    children=[]
    stack=stack+(name,)
    for a in lines:
        if a[0]!="99":
            if int(a[0])%100==0 and a[1]=="0":
                continue
            primitive=expand({"raw":":".join(a)})("raw")
            if children and not children[-1]["key"]:
                children[-1]["raw"]+=primitive
            else:
                children.append(dict(key=None,char=None,declared=None,raw=primitive,children=[],meta=[]))
            continue
        label=a[7]
        alt=variants.get(label)
        if alt and alt not in stack and len(lines)>1:
            node["meta"].append(dict(source=label,variant=alt))
            label=alt
        child=trace_node(label,records,unpack,variants,regions,codes,stack)
        children.append(dict(child,raw=project(child["raw"],a)))
    ranked=spatial(children,regions.get(k),code)
    if [id(v) for v in children]!=[id(v) for v in ranked]:
        node["meta"].append(dict(ids=regions.get(k),components=[r["key"]for r in ranked]))
    node["children"]=ranked
    node["raw"]=[v for branch in ranked for v in branch["raw"]]
    return node

def apply_tree(tree,segments,marks,code,offset=0,top=True):
    rows=[]
    log=tree["meta"].copy()
    if tree["children"]:
        index=offset
        for child in tree["children"]:
            seq,detail,mode=apply_tree(child,segments,marks,child["declared"],index,False)
            rows+=seq
            log+=detail
            index+=len(child["raw"])
    else:
        rows=split(dict(segments=segments[offset:offset+len(tree["raw"])]))
        for row in rows:
            row["parts"]=[v+offset for v in row["parts"]]
        terminal_types(rows)
    k=tree["char"]
    here=marks.get(k)if k else None
    if here and code and len(here[1])!=len(code):
        here=None
    output,mode=block_order(rows,code,here)
    if mode and not top:
        if (mode.get("page") or mode["permutation"]!=list(range(1,len(rows)+1))
                or any(v["primary"]!=r["primary"]for v,r in zip(output,rows))):
            log.append(dict(component=tree["key"],reading=mode))
    return output,log,mode


def normalize_component(key,table,unpack,codes,marks):
    k=symbol(key)
    code=codes[k]
    tree=trace_node(key,table["source"],unpack,table["variants"],table["regional"],codes)
    segments=flatten(tree["raw"])
    rows,log,mode=apply_tree(tree,segments,marks,code)
    if not mode:
        return dict(reason="参考笔数不同" if len(rows)!=len(code) else "笔类待对齐",
                    count=len(rows),raw="".join(t["primary"] for t in rows))
    return dict(code=code,source=key,rule="地区字形逐层对位",mapping=mode,trace=log,
                joins=[dict(parts=[i+1 for i in r["parts"]],rule=r["join"],gap=r["gap"])
                       for r in rows if len(r["parts"])>1],
                axes=[r["axis"] for r in rows])


def setup():
    table=read(ROOT/"regional.json")
    codes=read("order-reference.json")["codes"]
    for k,r in read("input.json").items():
        if r["official"]:
            codes[k]=r["official"]
    marks={}
    for p in Path("visible-standard").glob("*.json"):
        marks.update({k:(v["page"],v["marks"])for k,v in read(p).items()})
    return table,expand(table["source"]),codes,marks


def run():
    ctx=setup()
    table=ctx[0]
    rows={}
    for k,key in table["targets"].items():
        try:
            rows[k]=normalize_component(key,*ctx)
        except (ValueError,KeyError,IndexError) as exc:
            rows[k]=dict(reason="缺失部件或无法投影",failed=str(exc))
    save(ROOT/"ordered-regional.json",dict(archive=table["archive"],ids=table["ids_digest"],
        dataset=digest(ROOT/"regional.json"),interpreter=sha256(Path(__file__).read_bytes()).hexdigest(),
        rows=rows))
    print(Counter(row.get("rule") or row["reason"] for row in rows.values()))


if __name__=="__main__":
    run()
