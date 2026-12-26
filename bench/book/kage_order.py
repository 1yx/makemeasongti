"""Normalize GlyphWiki drawing primitives using external stroke codes only.

A font's draw order is not handwriting order. Record every join and movement
of the segments, and lock the resulting reference before reading any Song
geometry. Never use similarity to the target glyph to select a reference.
"""
from collections import Counter,defaultdict,deque
from pathlib import Path
from functools import lru_cache
from hashlib import sha256
import json
import math
import numpy as np
from bench.book.independent import read,save,align
from bench.book.kage_check import group,axis,direction,encoding
from engine.quad_audit import assignment


def ends(piece):
    return piece["axis"][0],piece["axis"][-1]


def split(record):
    result=[]
    for n,block in enumerate(group(record["segments"])):
        cls,pen=axis(block)
        raw=block[0]
        typ,start,finish=raw[:3]
        x,y=direction(pen)
        kinds={cls}
        # Short straight dots are drawn as small bars in some Ming variants.
        # Ambiguous interpretations are kept apart until the code is known.
        if len(block)==1:
            if (typ==1 and finish%100==32 and start%100==0
                    and -185<y<-15 and abs(x)<28):
                kinds.add("4")
            if typ==1 and x>0 and x<365 and abs(y)<=30 and start%100==0:
                kinds.add("4")
            if typ in (2,6,7) and finish%100==5:
                kinds.add("5")
            if typ==6 and start%100==7 and finish%100==0 and x>125:
                kinds.add("4")
            if typ in (2,6) and x<0 and y<0 and math.hypot(x,y)<230:
                kinds.add("4")
        result.append(dict(primary=cls,allowed="".join(sorted(kinds)),
                           mode=raw[:3],axis=pen,parts=[n]))
    return result


def joining(u,v):
    a,b=ends(u)
    c,d=ends(v)
    x,y=direction(u["axis"])
    dx,dy=direction(v["axis"])
    t,h,q=u["mode"]
    r,j,l=v["mode"]
    gap=math.dist(b,c)
    if t==1 and q==413 and r==1 and j%100==2 and gap<=10 and y<-100 and dx>40 and abs(dy)<8:
        return "竖转平底"
    if x<0 and y<0 and dx>0:
        if (t==6 and q%100==7 and r==2 and l%100==7 and gap<65
                and abs(dy)<dx*.72 and min(abs(y),dx)>80):
            return "撇转提"
        if (t==1 and h%100 in (0,32) and r==2 and j%100==7 and l%100==8
                and dy<0 and dx>abs(dy) and gap<50):
            return "撇转长点"
    if (u["primary"]=="5" and v["primary"]=="1" and r==2 and
            l%100==7 and dx>0 and dy>0 and math.dist(b,d)<12 and
            len(u["axis"])>=3 and u["axis"][-2][1]>b[1]+48 and
            math.dist(c,b)<240):
        return "竖部反接左下段"
    return None


def join(rows,n):
    # Only use necessary, mutually closest local continuations. A one-to-one
    # contact is identified by its geometry, independent of component order.
    if len(rows)<=n:
        return rows
    links=[]
    for i,a in enumerate(rows):
        for j,b in enumerate(rows):
            if i==j:
                continue
            why=joining(a,b)
            if why:
                direction=-1 if why=="竖部反接左下段" else 1
                dist=math.dist(a["axis"][-1],b["axis"][::direction][0])
                links.append((dist,i,j,direction,why))
    seen=set()
    groups={}
    for gap,i,j,direction,why in sorted(links):
        if i in seen or j in seen:
            continue
        if len(rows)-len(groups)<=n:
            return rows
        a,b=rows[i],rows[j]
        seen.update((i,j))
        groups[min(i,j)]=dict(mode=a["mode"],primary="5",allowed="5",join=why,
                              parts=a["parts"]+b["parts"],gap=round(gap,2),
                              axis=a["axis"]+b["axis"][::direction])
    return [groups.get(i,r)for i,r in enumerate(rows) if i not in seen or i in groups]


def assign_types(rows,code):
    """Resolve only forced interpretations of typographic dots and hooks."""
    values=[r["primary"]for r in rows]
    need=Counter(code)
    have=Counter(values)
    if have==need:
        return values
    for _ in rows:
        changed=False
        for a,surplus in (have-need).items():
            for b,short in (need-have).items():
                options=[i for i,r in enumerate(rows) if values[i]==a and b in r["allowed"]]
                if 0<len(options)<=min(short,surplus):
                    for i in options:
                        values[i]=b
                        have[a]-=1
                        have[b]+=1
                    changed=True
                    break
            if changed:
                break
        if not changed:
            break
    if have==need:
        return values


def stable(rows,code):
    if len(rows)!=len(code):
        return
    classes=assign_types(rows,code)
    if classes is None:
        return
    queues=defaultdict(deque)
    for i,c in enumerate(classes):
        queues[c].append(i)
    order=[queues[c].popleft()for c in code]
    return order,dict(rule="规范笔类内保序",classified="".join(classes))


def mark_features(line):
    coords=np.asarray(line)*[1,-1]
    dist=np.linalg.norm(np.diff(coords,axis=0),axis=1)
    if dist.sum()<.01:
        raise ValueError("无长度的参考骨架")
    xy=((coords[:-1]+coords[1:])*.5*dist[:,None]).sum(0)/dist.sum()
    return [*xy,*coords.min(axis=0),*coords.max(axis=0)]


def on_paper(rows,code,page,marks):
    """Resolve a reference against the printed table, not the Song output."""
    if len(rows)!=len(code):
        return
    paper=align(marks)
    pen=align([mark_features(r["axis"])for r in rows])
    delta=paper[:,None,:]-pen[None,:,:]
    cost=np.linalg.norm(delta[:,:,:2],axis=2)+.28*np.linalg.norm(delta[:,:,2:],axis=2)
    for i,c in enumerate(code):
        for j,r in enumerate(rows):
            if c not in r["allowed"]:
                cost[i,j]=100.
    order=assignment(cost.tolist())
    losses=[cost[i,j]for i,j in enumerate(order)]
    if max(losses)>.27:
        return
    # Swapping near-identical neighbors is not reliable evidence.
    margins=[cost[i,b]+cost[k,a]-losses[i]-losses[k]
             for i,a in enumerate(order)for k,b in enumerate(order) if k<i]
    if min(margins,default=1.)<.04:
        return
    return order,dict(rule="规范逐笔红墨对位",page=page,largest_error=round(float(max(losses)),4),
                      margin=round(float(min(margins,default=1.)),4))


def normalize(record,code,printed=None):
    raw=split(record)
    rows=join(raw,len(code))
    if len(rows)!=len(code):
        return dict(reason="参考笔数不同",count=len(rows),before=len(raw))
    decoded=on_paper(rows,code,*printed) if printed else None
    if not decoded:
        decoded=stable(rows,code)
    if not decoded:
        return dict(reason="笔类不能唯一还原",count=len(rows))
    order,details=decoded
    details["source"]=record["key"]
    details["code"]=code
    details["raw"]="".join(r["primary"]for r in rows)
    details["permutation"]=[i+1 for i in order]
    details["joins"]=[dict(parts=[i+1 for i in r["parts"]],rule=r["join"],gap=r["gap"])
                      for r in rows if len(r["parts"])>1]
    details["axes"]=[rows[i]["axis"]for i in order]
    return details


def main():
    source=Path("external/kage")
    dest=source/"ordered.json"
    refs=read(source/"segments.json")
    standard=read("order-reference.json")["codes"]
    inventory=read("input.json")
    gb=read("annex-c.json")["rows"]
    by_key={}
    marks={}
    for page in Path("visible-standard").glob("*.json"):
        marks.update({k:(v["page"],v["marks"])for k,v in read(page).items()})
    folio={}
    for k,g in refs["rows"].items():
        code=inventory[k]["official"] or standard[k]
        if not inventory[k]["official"] and code!=gb.get(k,{}).get("code"):
            folio[k]=dict(reason="规范来源冲突")
            continue
        folio[k]=normalize(g,code,marks.get(k))
    save(dest,dict(archive=refs["archive"],interpreter=sha256(Path(__file__).read_bytes()).hexdigest(),
                   rows=folio))
    print(Counter(r.get("rule") or r["reason"]for r in folio.values()),flush=True)


if __name__=="__main__":
    main()
