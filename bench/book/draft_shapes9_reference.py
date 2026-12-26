"""Build candidate whole-character evidence from external data, before Song.

All coordinates in exported reference packets are (x right, y up) in a
1024-unit cell with a bottom y of -128. A sampled centerline from an official
highlight is explicitly marked as an estimate. A component composition is
marked as such even if all its references agree.
"""
from collections import defaultdict
from functools import lru_cache
from itertools import chain
from math import hypot
import heapq
import re
import subprocess
from pathlib import Path
import cv2
import numpy as np
from draft_shapes9 import OUT,BOOK,KAGE,TSV,read,write,sig,file_key,external,b64decode,zlib


cv2.setNumThreads(1)


def points(ms):
    return np.asarray(list(chain.from_iterable(ms)),float)


def bounds(ms):
    p=points(ms)
    return np.array([p.min(axis=0),p.max(axis=0)])


def project(src,dst):
    off=src[0]
    scale=(dst[1]-dst[0])/np.maximum(1,src[1]-src[0])
    return np.stack([scale,dst[0]-off*scale])


def move(points,transform):
    a,b=transform
    return np.around(np.asarray(points)*a+b,3).tolist()


def move_path(raw,transform):
    """Apply a positive component affine map to absolute paired SVG coordinates."""
    if set(re.findall("[a-zA-Z]",raw))-set("MLQCZ"):raise ValueError("非绝对坐标路径")
    token=re.compile(r"[+-]?(?:\d+\.?\d*|\.\d+)")
    a,b=transform
    pos=0
    def sub(match):
        nonlocal pos
        j=pos%2
        pos+=1
        return f"{float(match[0])*a[j]+b[j]:.3f}".rstrip("0").rstrip(".")
    s=token.sub(sub,raw)
    if pos%2:raise ValueError("坐标维度不符")
    return s


def record(n,k,idx,method,a=None,extra=None):
    data=dict(pen=n,char=k,codepoint=f"U+{ord(k):04X}",slot=idx,method=method)
    if a:data.update(file=a["path"],line=a["line"],sha256=a["sha256"])
    if extra:data.update(extra)
    return data


def whole(k,route):
    key=route["source_key"]
    packet=external(key)
    name=route["available"][0]
    sample=packet["examples"][name]
    n=len(sample["medians"])
    assert n==len(route["code"])==len(sample["strokes"])
    return dict(char=k,strokes=sample["strokes"],medians=sample["medians"]),[
        record(i,key,i,name,sample) for i in range(1,n+1)]


def red_ink(r):
    mask=np.unpackbits(np.frombuffer(zlib.decompress(b64decode(r)),np.uint8)).reshape(80,80)
    return np.column_stack(np.nonzero(mask))[:,::-1].astype(float)*[1,-1]


def chart(ms,num=32):
    out=[]
    for m in ms:
        p=np.asarray(m,float)
        s=np.r_[0.,np.cumsum(np.linalg.norm(np.diff(p,axis=0),axis=1))]
        t=np.linspace(0,s[-1],num)
        out.append(np.column_stack([np.interp(t,s,p[:,j])for j in (0,1)]))
    return np.stack(out)


def distance(a,b):
    """Symmetric distance between two external point sets in common units."""
    d=((a[:,None,:]-b[None,:,:])**2).sum(axis=2)
    return float(np.mean(np.sqrt(d.min(axis=0)))+np.mean(np.sqrt(d.min(axis=1))))


def chains(segments,max_join=42,max_length=4):
    """Join open ends without relying on the drawing order of KAGE."""
    def visit(inds,path):
        yield inds,path
        if len(inds)>=max_length:return
        for j,p in enumerate(segments):
            if j in inds:continue
            if hypot(path[-1][0]-p[0][0],path[-1][1]-p[0][1])<=max_join:
                yield from visit((*inds,j),path+p[1:])
    for j,p in enumerate(segments):
        yield from visit((j,),p)


def assign(codes,red,segments):
    """Map raw external primitives to ordered external ink. No Song input."""
    transform=project(bounds(segments),bounds(red))
    choices=[[]for _ in codes]
    for ids,path in chains(segments):
        mask=sum(1<<j for j in ids)
        samples=chart([move(path,transform)],24)[0]
        for i,digit in enumerate(codes):
            if len(ids)>1 and digit!="5":continue
            value=distance(samples,red[i])
            choices[i].append((value,mask,ids,path))
    full=(1<<len(segments))-1
    for c in choices:c.sort()
    order=sorted(range(len(codes)),key=lambda i:(codes[i]=="5",-choices[i][1][0]+choices[i][0][0]))
    @lru_cache(None)
    def best(pos,used):
        if pos==len(order):return (0.,())if used==full else (1.e9,())
        low=1.e9
        chosen=()
        for value,m,ids,path in choices[order[pos]]:
            if value>=low:break
            if m&used:continue
            cost,sel=best(pos+1,used|m)
            if value+cost<low:
                low=value+cost
                chosen=((ids,path),)+sel
        return low,chosen
    cost,pairs=best(0,0)
    if len(pairs)!=len(codes):raise ValueError("外部图元无法按逐笔红墨完整配对")
    result=[None]*len(codes)
    for i,p in zip(order,pairs):result[i]=p
    return result


def as_ink(a):
    return np.column_stack(np.nonzero(a))[:,::-1].astype(float)*[1,-1]


def high_red(gf):
    """Re-render small official PDF cells at 1152 dpi. Retain the printed highlight only."""
    f=Path("../../vendor/standards/gf-0023-2020.pdf")
    assert sig(f)==read(OUT/"sources.json")["gf_pdf"]
    ans=[]
    r=4
    for (x,y),item in zip(gf["origins"],gf["masks"],strict=True):
        cmd=["pdftoppm","-f",str(gf["page"]),"-singlefile","-r",str(288*r),
             "-x",str((x-40)*r),"-y",str((y-40)*r),"-W",str(80*r),"-H",str(80*r),str(f)]
        img=cv2.imdecode(np.frombuffer(subprocess.check_output(cmd),np.uint8),cv2.IMREAD_COLOR)
        mask=(img[:,:,2].astype(int)-img[:,:,1]>53).astype(np.uint8)
        ref=np.unpackbits(np.frombuffer(zlib.decompress(b64decode(item)),np.uint8)).reshape(80,80)
        mask&=cv2.resize(cv2.dilate(ref,np.ones((3,3),np.uint8)),None,fx=r,fy=r,interpolation=cv2.INTER_NEAREST)
        if mask.sum()<12:raise ValueError("重取红墨失败")
        ans.append(mask)
    return ans


def centerline(mask,guide):
    """Shortest interior trace between terminal ink points nearest external guides.

    Prefer the interior of the printed red stripe. Coordinates are approximate.
    """
    dt=cv2.distanceTransform(mask,cv2.DIST_L2,5)
    pix=as_ink(mask)
    ends=[np.asarray(guide[i])for i in [0,-1]]
    syms=[]
    for target in ends:
        d=np.linalg.norm(pix-target,axis=1)
        i=np.argmin(d-.95*dt[mask>0])
        x,y=pix[i]
        syms.append((int(-y),int(x)))
    a,b=syms
    # Some KAGE curves leave a terminal hook to the brush head. Only
    # continue along a visibly connected run of printed red beyond the
    # projected end. Do not invent hook geometry from a pen label.
    raw={a:0.}
    walk=[(0.,a)]
    while walk:
        cost,u=heapq.heappop(walk)
        if cost>raw[u]:continue
        for dy in [-1,0,1]:
            for dx in [-1,0,1]:
                if dy==dx==0:continue
                v=(u[0]+dy,u[1]+dx)
                if not(0<=v[0]<mask.shape[0]and 0<=v[1]<mask.shape[1]and mask[v]):continue
                t=cost+hypot(dy,dx)
                if t>=raw.get(v,np.inf):continue
                raw[v]=t
                heapq.heappush(walk,(t,v))
    far=max(raw,key=lambda v:raw[v]+.8*float(dt[v]))
    radius=max(2.,float(dt.max()))
    if raw[far]-raw.get(b,np.inf)>1.55*radius and hypot(far[0]-b[0],far[1]-b[1])>1.75*radius:
        b=far
    pending=[(0.,a)]
    scores={a:0.}
    prior={}
    while pending:
        cost,u=heapq.heappop(pending)
        if cost>scores[u]:continue
        if u==b:break
        for dy in [-1,0,1]:
            for dx in [-1,0,1]:
                if dy==dx==0:continue
                v=(u[0]+dy,u[1]+dx)
                if not(0<=v[0]<mask.shape[0]and 0<=v[1]<mask.shape[1]and mask[v]):continue
                t=cost+hypot(dy,dx)*(1+15/(float(dt[v])+1)**2)
                if t>=scores.get(v,np.inf):continue
                scores[v]=t
                prior[v]=u
                heapq.heappush(pending,(t,v))
    if b not in prior:raise ValueError("红墨不连通")
    trace=[b]
    while trace[-1]!=a:trace.append(prior[trace[-1]])
    path=np.array([(x,-y)for y,x in trace[::-1]],np.float32)
    return cv2.approxPolyDP(path,.85,False).reshape(-1,2)


def red_outline(mask,transform):
    contours,_=cv2.findContours(mask,cv2.RETR_LIST,cv2.CHAIN_APPROX_SIMPLE)
    sub=[]
    for c in contours:
        pts=move(c.reshape(-1,2)*[1,-1],transform)
        if len(pts)<3:continue
        sub.append("M"+" L".join(f"{x} {y}"for x,y in pts)+"Z")
    return " ".join(sub)


def official(k,route):
    r=external(k)
    red=r["red"]
    q=high_red(red)
    cells=list(map(as_ink,q))
    seg=[s[-1]for s in r["kage"]["segments"]]
    pairs=assign(route["code"],cells,seg)
    full_box=bounds(cells)
    to_ink=project(bounds(seg),full_box)
    normal=project(full_box,np.array([[65.,-63.],[959.,831.]]))
    strokes=[]
    medians=[]
    refs=[]
    for i,(mask,(indexes,p))in enumerate(zip(q,pairs,strict=True),1):
        guide=move(p,to_ink)
        center=centerline(mask,guide)
        medians.append(move(center,normal))
        strokes.append(red_outline(mask,normal))
        refs.append(record(i,k,i,"GF 0023 红墨及近似中线",extra=dict(
            page=red["page"],serial=r["gf"]["id"],original_center=red["origins"][i-1],dpi=1152,
            kage_segments=[a+1 for a in indexes],kage_key=r["kage"]["key"],
            red_pixels=int(mask.sum()),estimated_median=True)))
    return dict(char=k,strokes=strokes,medians=medians),refs
