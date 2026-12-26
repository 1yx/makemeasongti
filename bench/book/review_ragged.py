"""Read-only, display-scale observations of signed glyphs.

The observer does not run the cutter, select any replacement or set a verdict.
Morphology estimates local features on a 100 CSS-pixel grid. A separate pen
trace measurement observes U-turns and excursions of the actual saved line.
"""
from collections import Counter
import json
from math import dist, hypot
from pathlib import Path
import re
import time

import cv2
import numpy as np
from bench.book.current import downstream
from bench.book.review_evidence import read,sha,ROOT

TARGET=ROOT/"review18"
RES=5
PX=1024./100
S=RES/PX
MARGIN=32
WIDTH=RES*100+MARGIN*2
DISK=np.uint8(np.fromfunction(lambda y,x: (x-5)**2+(y-5)**2<=25,(11,11)))
COMMANDS=re.compile(r"([MLCQ])\s*([^MLCQZ]+)")
TOKENS=re.compile(r"[-+]?(?:\d*\.\d+|\d+\.?)(?:[Ee][+-]?\d+)?")
QWEIGHTS=[((1-t)**2,2*t*(1-t),t*t)for t in (j/12 for j in range(1,13))]
CWEIGHTS=[((1-t)**3,3*t*(1-t)**2,3*(1-t)*t*t,t**3)for t in (j/16 for j in range(1,17))]
cv2.setNumThreads(1)


def write(path,data):
    tmp=path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data,ensure_ascii=False,separators=(",",":"))+"\n")
    tmp.replace(path)


def allowed(path):
    return "repairs"not in path.parts and "repairs"not in path.resolve().parts


def existing():
    manifest=read(ROOT/"manifest.json")
    files={k:Path(v) for k,v in manifest.items() if allowed(Path(v))}
    conflicts=downstream(ROOT.resolve(),files)
    assert not conflicts and all(allowed(f)for f in files.values())
    return files,len(manifest)-len(files)


def controls():
    for t in read(ROOT/"contrast/manifest.json"):
        path=ROOT/t["file"]
        assert allowed(path)
        yield t["group"],t["char"],path,t["sha256"],t["focus"]


def card(total,done,keys,mode="working",label="全表笔缘与运笔独立抽检",prior=1506):
    write(ROOT/"agents/review.json",dict(stage="逐笔复核",task=label,
        upstream="可访问的成稿与文津原字",total=total,released=total,done=done,
        changed=0,status=mode,phase="verify",prior_extra=prior,keys=keys[:8]))


def loops(path):
    """Flatten absolute SVG outlines, preserving every winding and corner."""
    active=[]
    for op,args in COMMANDS.findall(path):
        if op=="M" and active:
            if len(active)>2:
                yield active
            active=[]
        values=list(map(float,args.split()))
        if op in ("M","L"):
            active.append(tuple(values))
        elif op=="Q":
            x,y=active[-1]
            c,d,u,v=values
            active.extend((a*x+b*c+e*u,a*y+b*d+e*v)for a,b,e in QWEIGHTS)
        elif op=="C":
            x,y=active[-1]
            c,d,u,v,p,q=values
            active.extend((a*x+b*c+e*u+f*p,a*y+b*d+e*v+f*q)for a,b,e,f in CWEIGHTS)
    if len(active)>2:
        yield active


def contours(path):
    return [np.int32(np.rint((np.array(t)*S+[MARGIN,MARGIN+100*S])*16))for t in loops(path)]


def ink_mask(path):
    mask=np.zeros((WIDTH,WIDTH),np.uint8)
    cv2.fillPoly(mask,contours(path),1,shift=4)
    return cv2.distanceTransform(mask,cv2.DIST_L2,5)


def point(x,y):
    return [round((x-MARGIN)/S,3),round((y-MARGIN)/S-100,3)]


def local_mask(path):
    rings=contours(path)
    pp=np.concatenate(rings)
    x,y,w,h=cv2.boundingRect(pp)
    x0=max(0,x//16-8)
    y0=max(0,y//16-8)
    x1=min(WIDTH,(x+w)//16+9)
    y1=min(WIDTH,(y+h)//16+9)
    mask=np.zeros((y1-y0,x1-x0),np.uint8)
    offset=np.int32([16*x0,16*y0])
    cv2.fillPoly(mask,[t-offset for t in rings],1,shift=4)
    return mask,x0,y0


def changes(stroke,ink):
    """Small peninsulas and narrow indentations relative to a round probe."""
    mask,x0,y0=local_mask(stroke)
    round_in=cv2.dilate(cv2.erode(mask,DISK),DISK)
    round_out=cv2.erode(cv2.dilate(mask,DISK),DISK)
    removed=mask-round_in
    added=round_out-mask
    window=ink[y0:y0+mask.shape[0],x0:x0+mask.shape[1]]
    out=[]
    for tag,patch,base in (("尖片",removed,1-round_in),("细凹",added,round_out)):
        if cv2.countNonZero(patch)<14:
            continue
        n,labels,stats,means=cv2.connectedComponentsWithStats(patch)
        sizes=stats[:,4]
        ranges=np.nonzero(sizes[1:]>=14)[0]+1
        if not len(ranges):
            continue
        departure=cv2.distanceTransform(base,cv2.DIST_L2,5)
        for t in ranges:
            x,y,w,h,count=stats[t].tolist()
            if max(w,h)<6:
                continue
            roi=np.s_[y:y+h,x:x+w]
            blob=(labels[roi]==t)
            outside=departure[roi]
            depth=float(outside[blob].max())/RES
            if not .83<depth<100:
                continue
            # Ignore a typeface point exposed to white space, e.g. the
            # original end of a left-falling stroke.
            available=window[roi][blob]
            inside=int((available>=4).sum())
            far=(outside[blob]>=depth*RES*.65)
            hidden=float(available[far].max())/RES
            if inside<7 or hidden<.75:
                continue
            yy,xx=np.unravel_index((outside*blob).argmax(),blob.shape)
            out.append(dict(kind=tag,position=point(x0+x+xx,y0+y+yy),
                            span_px=round(max(w,h)/RES,2),area_px2=round(count/RES**2,3),
                            internal_area_px2=round(inside/RES**2,3),
                            depth_px=round(depth,3),ink_margin_px=round(hidden,3)))
    return out


def turns(points):
    """Deviation of the visible pen direction, insensitive to line sampling."""
    pts=np.float32(points)
    if len(pts)<3:
        return []
    v=cv2.approxPolyDP(pts,PX*.22,False).reshape(-1,2).tolist()
    result=[]
    for a,b,c in zip(v,v[1:],v[2:]):
        u=dist(a,b)
        w=dist(b,c)
        if min(u,w)<PX*.68:
            continue
        cosine=((b[0]-a[0])*(c[0]-b[0])+(b[1]-a[1])*(c[1]-b[1]))/(u*w)
        loss=u+w-dist(a,c)
        if cosine<-.50 and loss>PX*1.15:
            result.append(dict(kind="中线急回",position=b,directions=[a,b,c],
                               depth_px=round(loss/PX,3),cosine=round(cosine,4),
                               endpoint=bool(a==v[0]or c==v[-1])))
    return result


def scan(path,k):
    assert allowed(path)
    payload=path.read_bytes()
    g=json.loads(payload)
    assert g["char"]==k and len(g["strokes"])==len(g["medians"])
    source=(ROOT/f"data/font-inputs/{ord(k):x}.json").read_bytes()
    mask=ink_mask(json.loads(source)["path"])
    events=[]
    for i,(stroke,median)in enumerate(zip(g["strokes"],g["medians"],strict=True),1):
        events.extend(dict(stroke=i,**p) for p in changes(stroke,mask)+turns(median))
    return dict(path=str(path),glyph_sha256=sha(payload),ink_sha256=sha(source),
                stroke_count=len(g["strokes"]),observations=events)


def save_progress(data):
    write(TARGET/"observations.json",data)
    items=[row for t in data.values() for row in t["observations"]]
    results=dict(glyphs=len(data),strokes=sum(t["stroke_count"]for t in data.values()),
                 glyphs_with_observations=sum(bool(t["observations"])for t in data.values()),
                 observations=Counter(t["kind"]for t in items))
    write(TARGET/"observations-counts.json",results)
    print(results,flush=True)


def run():
    TARGET.mkdir(exist_ok=True,parents=True)
    start=time.time()
    queue,omitted=existing()
    card(len(queue),0,"".join(queue))
    write(TARGET/"scan-inputs.json",{k:str(v)for k,v in queue.items()})
    write(TARGET/"scope.json",dict(available=len(queue),unavailable=omitted,
              css_size=100,raster_per_pixel=RES,method="独立观察笔缘细片、窄凹与中线反向。无验收结论。"))
    historic={}
    for group,k,p,digest,focus in controls():
        details=scan(p,k)
        assert details["glyph_sha256"]==digest
        historic.setdefault(group,{})[k]=dict(focus=focus,**details)
    write(TARGET/"controls.json",historic)
    print("历史样本",[(k,len(z))for k,z in historic.items()],flush=True)
    data={}
    old=TARGET/"observations.json"
    cache=read(old)if old.exists()else {}
    keys="".join(queue)
    for idx,(k,path)in enumerate(queue.items()):
        row=cache.get(k)
        if (row and row["path"]==str(path) and row["glyph_sha256"]==sha(path.read_bytes())
            and row["ink_sha256"]==sha((ROOT/f"data/font-inputs/{ord(k):x}.json").read_bytes())):
            data[k]=row
        else:
            data[k]=scan(path,k)
        if (idx+1)%64==0:
            card(len(queue),idx+1,keys[idx+1:])
        if (idx+1)%1024==0:
            save_progress(data)
    save_progress(data)
    card(len(queue),len(queue),keys[-8:])
    print("elapsed",round(time.time()-start,1),flush=True)


if __name__=="__main__":
    run()
