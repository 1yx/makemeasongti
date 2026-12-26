"""Additional angular observations independent of the 100px round probe."""
from math import dist
from collections import Counter
import json
import cv2
import numpy as np
from bench.book.review_ragged import ROOT,TARGET,RES,MARGIN,S,read,write,ink_mask,loops,PX,card,sha,existing,allowed
from pathlib import Path


def dot(a,b):
    return a[0]*b[0]+a[1]*b[1]


def cross(a,b):
    return a[0]*b[1]-a[1]*b[0]


def bends(path,ink,closed):
    parts=loops(path)if closed else [path]
    for raw in parts:
        pts=cv2.approxPolyDP(np.float32(raw),PX*.14,closed).reshape(-1,2).tolist()
        n=len(pts)
        if n<3:
            continue
        if closed:
            winding=1 if cv2.contourArea(np.float32(pts),oriented=True)>0 else -1
            pts=pts+pts[:3]
        def room(p):
            x=round(p[0]*S+MARGIN)
            y=round((p[1]+100)*S+MARGIN)
            return float(ink[y,x])/RES
        for z in range(n if closed else n-2):
            a,b,c=pts[z:z+3]
            u,v=dist(a,b),dist(b,c)
            if min(u,v)<PX*.48:
                continue
            p=(b[0]-a[0],b[1]-a[1])
            q=(c[0]-b[0],c[1]-b[1])
            x=dot(p,q)/(u*v)
            if x<-.62 and min(u,v)>.75*PX and room(b)>.6:
                if closed:
                    tag="笔缘折回" if winding*cross(p,q)>0 else "笔缘内缺"
                    yield dict(kind=tag,position=b,ink_px=round(room(b),3),
                        angle=round(float(np.degrees(np.arccos(min(1.,-x)))),2),
                        extent_px=round(min(u,v)/PX,3),arms=[a,b,c])
                continue
            if z+3>=len(pts) or abs(x)>.72 or v>PX*4.8:
                continue
            d=pts[z+3]
            w=dist(c,d)
            if w<.7*PX:
                continue
            r=(d[0]-c[0],d[1]-c[1])
            if abs(dot(r,q))>.72*w*v or dot(p,r)<.72*u*w:
                continue
            if cross(p,q)*cross(q,r)>=0 or min(u,w)<v*.5:
                continue
            height=abs(cross(q,p))/(u*PX)
            if height<.82 or (closed and min(room(b),room(c))<.61):
                continue
            yield dict(kind="笔缘台阶"if closed else "中线偏移",position=[(b[0]+c[0])/2,(b[1]+c[1])/2],
                       ink_px=round(min(room(b),room(c)),3),extent_px=round(height,3),arms=[a,b,c,d])


def inspect(k,row):
    path=Path(row["path"])
    assert allowed(path)
    payload=path.read_bytes()
    raw=(ROOT/f"data/font-inputs/{ord(k):x}.json").read_bytes()
    assert sha(payload)==row["glyph_sha256"] and sha(raw)==row["ink_sha256"]
    g=json.loads(payload)
    body=ink_mask(json.loads(raw)["path"])
    notes=[]
    for n,(p,m)in enumerate(zip(g["strokes"],g["medians"],strict=True),1):
        for curve,closed in ((p,True),(m,False)):
            notes.extend(dict(stroke=n,**z) for z in bends(curve,body,closed))
    return dict(glyph_sha256=row["glyph_sha256"],observations=notes)


def run():
    table=read(TARGET/"observations.json")
    sample=read(TARGET/"controls.json")
    edges={}
    previous={}
    for group,batch in sample.items():
        previous[group]={k:inspect(k,r)for k,r in batch.items()}
    write(TARGET/"angles-controls.json",previous)
    keys="".join(table)
    for n,(k,r) in enumerate(table.items(),1):
        edges[k]=inspect(k,r)
        if n%64==0:
            card(len(table),n,keys[n:],label="全表隐蔽转角与回折复盘")
        if n%2048==0:
            write(TARGET/"angles.json",edges)
    write(TARGET/"angles.json",edges)
    print(len(table),Counter(t["kind"] for r in edges.values()for t in r["observations"]))
    card(len(table),len(table),keys[-8:],label="全表隐蔽转角与回折复盘")


if __name__=="__main__":
    run()
