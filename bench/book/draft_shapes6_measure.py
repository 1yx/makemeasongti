"""Independent observations for the raw primitive and median review.

A repeated primitive is recorded only when its entire sampled curve and
headers coincide. No character, text sequence, interpretation or QA score is
used to combine primitives. This file never edits deposited glyphs.
"""
from collections import Counter,defaultdict
from math import hypot
import json
from shapely.geometry import LineString
from draft_shapes6 import BOOK,OUT,ROOT,latest,file_key,digest,read,write,load_source
from engine.outlines import shape,parse
from draft_shapes6_panels import ref,render


def duplicates(segments):
    groups=defaultdict(list)
    for i,p in enumerate(segments,1):
        groups[json.dumps(p,separators=(",",":"),sort_keys=True)].append(i)
    return [p for p in groups.values()if len(p)>1]


def observe_vector(name,m):
    x,y=m[0]
    dx,dy=m[-1][0]-x,m[-1][1]-y
    peak=max(p[1] for p in m)-y
    dip=y-min(p[1] for p in m)
    reach=max(p[0] for p in m)-x
    left=x-min(p[0] for p in m)
    hint=None
    if name=="横" and (dx<=0 or abs(dy)>dx*.38):
        hint="横向异常"
    if name=="提" and (dx<=0 or dy<=0):
        hint="提尾走向"
    if name in ("竖","竖钩") and (dip<=0 or dip<abs(dx)*.66):
        hint="竖向异常"
    if name in ("撇","平撇") and (dx>=0 or dy>=0):
        hint="撇向异常"
    if name in ("捺","平捺") and (dx<=0 or peak>max(dip,12)):
        hint="捺向异常"
    if name in ("点","平点") and dy>=0:
        hint="点向异常"
    if name=="竖弯钩" and dip>0 and (dy+dip)>reach*.56:
        hint="提脚与竖弯"
    return dict(dx=round(dx,3),dy=round(dy,3),right=round(reach,3),left=round(left,3),
                above=round(peak,3),below=round(dip,3),hint=hint)


def observe(g,labels,primitives):
    seen=duplicates(primitives)
    strokes=[]
    for n,(s,m,t) in enumerate(zip(g["strokes"],g["medians"],labels,strict=True),1):
        p=shape(parse(s))
        a=LineString(m)
        stats=observe_vector(t,m)
        stats.update(n=n,label=t,components=len(getattr(p,"geoms",[p])),
            outside=round(a.difference(p).length,4),length=round(a.length,4),simple=a.is_simple,
            area=round(p.area,3),side_extent=round(max((p.exterior.hausdorff_distance(a) if p.geom_type=="Polygon" else p.hausdorff_distance(a)),0),3))
        strokes.append(stats)
    return dict(exact_repeat=seen,strokes=strokes)


def active():
    original=read(OUT/"queue.json")
    q={}
    sources=latest(original)
    for k,v in original.items():
        if k not in sources:raise ValueError("版本冲突")
        p=sources[k]
        if "repairs" in p.parts or not p.is_relative_to(ROOT):raise ValueError("不在本批范围内")
        raw=digest(p.read_bytes())
        f=BOOK/f"postflight/records/{file_key(k)}.json"
        post=read(f)if f.is_file()else {}
        if post.get("sha256")==raw and post.get("unchanged") is False:raise ValueError("出现新浏览器稿")
        if raw==v["source_glyph_sha256"]:
            q[k]=v
            continue
        revised=dict(v,source_glyph_sha256=raw,file=str(p.relative_to(ROOT)),
                     prior_sha256=v["source_glyph_sha256"],source_file_group=p.parents[1].name)
        old=load_source(k,v)
        new=load_source(k,revised)
        revised["superseded_strokes"]=sorted({j for field in ("strokes","medians")
           for j,(a,b) in enumerate(zip(old[field],new[field],strict=True),1)if a!=b})
        q[k]=revised
    return q


def main():
    q=active()
    newer=[k for k,v in q.items()if "prior_sha256" in v]
    if newer:
        render(newer,q,"update",True)
    write(OUT/"current.json",q)
    rows={}
    hints=defaultdict(list)
    sides=[]
    for k,v in q.items():
        g=load_source(k,v)
        s,raw=ref(k,v)
        obs=observe(g,v["sequence"],s["kage"]["segments"])
        rows[k]=dict(source_sha256=v["source_glyph_sha256"],**obs)
        for e in obs["strokes"]:
            reason=e["hint"]
            if reason:hints[reason].append([k,e["n"]])
            if e["outside"]>0.01 or not e["simple"] or e["components"]!=1:
                hints["分离或越界"].append([k,e["n"]])
            sides.append((e["side_extent"],k,e["n"]))
    write(OUT/"observation.json",rows)
    write(OUT/"hints.json",dict(groups=hints,side_order=sorted(sides,reverse=True)[:36]))
    print("source updates",newer)
    print("exactly repeated",{k:o["exact_repeat"]for k,o in rows.items()if o["exact_repeat"]})
    print("count",len(sides))
    print("observations",{r:[len(p),p[:16]]for r,p in hints.items()})
    print("farthest edge slots",[(k,n)for d,k,n in sorted(sides,reverse=True)[:25]])


if __name__=="__main__":
    main()
