"""Compare original GlyphWiki strokes, WenJin ink and a second printed font.

The GlyphWiki row is an ordered list of drawing primitives. Its index is
retained verbatim for inspection. No assumption is made that these are
handwriting strokes, that they use Chinese order, or that every contour
can be mapped to precisely one primitive.
"""
import os
os.environ['SONGTI_ORDER_OTHER']='1'
from argparse import ArgumentParser
from functools import lru_cache
from collections import Counter
from pathlib import Path
from hashlib import sha256
import math
import json
import numpy as np
import cv2

from order_roll import ROOT, FINAL, BOOK, ORDER, read, save, slot, digest
from order_sheet import paths, layers, PALETTE


@lru_cache(maxsize=1)
def archive():
    src=BOOK/'external/kage/segments.json'
    db=read(src)
    return db['rows'],dict(file=str(src),sha256=digest(src),url=db["url"],archive=db["archive"])


def resample(xy):
    all_lines=np.vstack(xy)
    lo=all_lines.min(0)
    extent=np.maximum(all_lines.max(0)-lo,1)
    strokes=[]
    for line in xy:
        pts=(np.array(line)-lo)/extent*100
        length=np.r_[0,np.hypot(*np.diff(pts,axis=0).T).cumsum()]
        at=np.linspace(0,length[-1],max(4,math.ceil(length[-1])))
        strokes.append(np.column_stack([np.interp(at,length,p) for p in pts.T]))
    return strokes, [lo.tolist(),extent.tolist()]


def tangent(p):
    delta=np.gradient(p,axis=0)
    return delta/np.maximum(np.hypot(*delta.T),1.e-6)[:,None]


def score(ink,raw):
    # Sample a Songti stroke at regular arclengths and find the closest
    # original segment in a local region. Use both position and local axis
    # to avoid assigning a rising diagonal to a crossing horizontal.
    cloud=np.vstack(raw)
    directions=np.vstack([tangent(p) for p in raw])
    flags=np.repeat(np.arange(1,len(raw)+1),list(map(len,raw)))
    inverse=[]
    for line in ink:
        a=tangent(line)
        ds=np.sum(line*line,axis=1)[:,None]+np.sum(cloud*cloud,axis=1)-2*line@cloud.T
        cos=a@directions.T
        picked=np.argmin(ds+15*(1-np.abs(cos)),axis=1)
        sid=flags[picked]
        gaps=np.sqrt(np.maximum(ds[np.arange(len(line)),picked],0))
        # At intersections a single point has too little directional evidence.
        dot=cos[np.arange(len(line)),picked]
        valid=(gaps<=6)&(np.abs(dot)>.7)
        votes=[dict(index=int(j),seen=int(n),forward=int(((sid==j)&valid&(dot>0)).sum()),
                    reverse=int(((sid==j)&valid&(dot<0)).sum())) for j,n in Counter(sid).most_common()]
        def rounded(v):return round(float(v),3)
        def point(p):return [rounded(x) for x in p]
        inverse.append(dict(stroke=len(inverse)+1,start=point(line[0]),end=point(line[-1]),
                         samples=len(line),nearby=int(valid.sum()),forward=int((valid&(dot>0)).sum()),
                         reverse=int((valid&(dot<0)).sum()),distance_p90=rounded(np.quantile(gaps,.90)),
                         distance_max=rounded(gaps.max()),raw=votes))
    return inverse


def repeated(sequence, signs, strokes):
    # Only consecutive equal-type pairs. Retain direct GF evidence separately.
    out=[]
    for i,(a,b) in enumerate(zip(signs,signs[1:])):
        if a!=b:continue
        u,v=sequence[i:i+2]
        d=np.subtract(v['bbox'],u['bbox'])
        dx,dy=(d[:2]+d[2:])/2
        raw=[]
        for s in strokes[i:i+2]:
            leader=s["raw"][0]
            raw.append(leader["index"] if leader["seen"]>=.55*s["samples"] else None)
        out.append(dict(strokes=[i+1,i+2],kind=a,offset=[round(dx,2),round(dy,2)],raw=raw,
                        descending=bool(all(raw) and raw[0]>raw[1]),
                        revisit=bool((abs(dx)>abs(dy)*1.6 and dx<-120) or (abs(dy)>abs(dx)*1.6 and dy>120))))
    return out


def compare(k,g,ev,heiti,ref):
    # Genuine unmerged segment paths and cap codes stay in the audit record.
    sequence=[s[3] for s in ref["segments"]]
    ink,frame=resample(g['medians'])
    raw,ref_frame=resample(sequence)
    rows=score(ink,raw)
    repeated_pairs=repeated(ev['strokes'],ev['code'],rows)
    reverse=[v["stroke"] for v in rows if v["reverse"]>=max(5,v["samples"]*.57)]
    distant=[v["stroke"] for v in rows if v["distance_p90"]>7.]
    weak=[v["stroke"] for v in rows if v["nearby"]<v["samples"]*.45]
    swaps=[v["strokes"] for v in repeated_pairs if v["descending"]]
    backtrack=[v["strokes"] for v in repeated_pairs if v["revisit"]]
    return dict(glyph=ref["key"],primitives=ref['segments'],count=len(raw),frame=ref_frame,song_frame=frame,
                heiti=ev["heiti"],heiti_sha256=sha256(heiti.encode()).hexdigest() if heiti else None,
                raw_strokes=rows,reverse=reverse,distant=distant,weak=weak,adjacent=repeated_pairs,
                decreasing=swaps,spatial=backtrack)


def plot(g,ref,heiti,heading):
    all_ids=range(1,len(g['medians'])+1)
    out=[f'<rect width="315" height="126" fill="#fcfbf9"/><text x="4" y="13" font-size="13">{heading}</text>',
        paths(layers(g,all_ids),0,17)]
    for i,segment in enumerate(ref['segments']):
        line=segment[3]
        x,y=line[0]
        pts=" ".join(f"{x},{y}"for x,y in line)
        color=PALETTE[i%len(PALETTE)]
        out.append(paths(f'<polyline points="{pts}" stroke="{color}" stroke-width="29" stroke-linecap="round" fill="none"/><circle r="10" cx="{x}" cy="{y}" fill="white"/>',106,17))
    if heiti:
        out.append(f'<image x="211" y="17" width="100" height="100" opacity=".35" href="data:image/png;base64,{heiti}"/>')
    for i,line in enumerate(g['medians']):
        pts=" ".join(f"{x},{y}"for x,y in line)
        color=PALETTE[i%len(PALETTE)]
        x,y=line[0]
        out.append(paths(f'<polyline points="{pts}" stroke="{color}" stroke-width="13" fill="none"/><circle r="9" cx="{x}" cy="{y}" fill="white" stroke="{color}" stroke-width="4"/>',211,17))
    return ''.join(out)


def sheet(n):
    batch=slot(n)
    ev=read(batch/"evidence.json")
    black=read(batch/"heiti.json")
    refs,source=archive()
    save(ROOT/'archive.json',source)
    records={}
    width=317
    height=128
    cols=4
    svg=[f'<svg xmlns="http://www.w3.org/2000/svg" width="{width*cols}" height="{height*math.ceil(len(ev)/cols)}">']
    for j,(k,v) in enumerate(ev.items()):
        p=FINAL/f'glyphs/{k}.json'
        g=read(p)
        ht=black.get(k)
        witness=compare(k,g,v,ht,refs[k])
        witness['source_sha256']=digest(p)
        records[k]=witness
        tag=f"{j+1} {k} {len(g['medians'])}/{witness['count']} {witness['glyph']}"
        card=plot(g,refs[k],ht,tag)
        svg.append(f'<g transform="translate({j%cols*width},{j//cols*height})">{card}</g>')
    (batch/"compare.svg").write_text("".join(svg)+"</svg>")
    save(batch/"elements.json",records)
    print(n,len(records),sum(bool(v["reverse"])for v in records.values()),flush=True)


if __name__=="__main__":
    ap=ArgumentParser(description=__doc__)
    ap.add_argument('batches',type=int,nargs='+')
    for n in ap.parse_args().batches:sheet(n)
