"""Review each primitive next to the corresponding forms, without interpreting KAGE order."""
from base64 import b64encode
from html import escape
from math import ceil
from pathlib import Path

import cv2
import numpy as np

from draft_shapes6 import OUT,BOOK,ROOT,read,write,digest,file_key,load_source
from draft_shapes4_plates import frame
from draft_shapes3_plates import poly,axis,R,D,LIGHT,B,to_png
from order_silhouettes import red_masks
from draft_draw import PALETTE

COLOUR="#e5951b"
COL=62
LEFT=238
BATCH=6


def label(x,y,s,colour=D,size=12):
    return f'<text x="{x}" y="{y}" font-size="{size}" fill="{colour}">{escape(str(s))}</text>'


def ref(k,info,root=OUT):
    f=root/f"input/{file_key(k)}.json"
    assert digest(f.read_bytes())==info["external_sha256"]
    src=read(f)
    f=BOOK/f"data/font-inputs/{ord(k):x}.json"
    assert digest(f.read_bytes())==info["source_font_sha256"]
    return src,read(f)["path"]


def kage(item,colour,width,ends=False):
    kind,head,tail,pts=item
    if len(pts)<2:
        return ""
    # The local file already contains sampled polylines in native units.
    s=f'M {pts[0][0]} {pts[0][1]} L '+" ".join(f"{x} {y}"for x,y in pts[1:])
    body=f'<path d="{s}" stroke="{colour}" stroke-width="{width}" fill="none" stroke-linecap="round"/>'
    if ends:
        for (x,y),c in zip([pts[0],pts[-1]],["#9c2026","#277e56"]):
            body+=f'<circle cx="{x}" cy="{y}" r="22" fill="{c}"/>'
    return body


def strip(x,y,ink,body,i,legend,colour=D,size=COL-2):
    return (frame(x,y,size,size,ink+body,scale=size/1024)
        +label(x+1,y+size+11,str(i+1)+legend,colour,11))


def view(i):
    return f'<use href="#{i}"/>'


def redrow(masks,y):
    cells=[]
    all_mask=masks.max(axis=0).astype(bool)
    for i,m in enumerate(masks):
        img=np.full((*m.shape,3),249,np.uint8)
        img[all_mask]=[218,218,218]
        img[m.astype(bool)]=[50,50,170]
        ok,encoded=cv2.imencode(".png",img)
        assert ok
        data=b64encode(encoded.tobytes()).decode()
        x=LEFT+i*COL
        cells.append(f'<image x="{x}" y="{y}" width="59" height="59" href="data:image/png;base64,{data}"/>')
    return "".join(cells)


def draw(k,z,y,all_ext=False,root=OUT):
    g=load_source(k,z)
    s,raw=ref(k,z,root)
    primitives=s["kage"]["segments"]
    prefix=f"i{ord(k):x}"
    native=prefix+"n"
    other=prefix+"k"
    body=[f'<g transform="translate(0 {y})"><defs><g id="{native}">'+poly(raw,"#e2dfdc")
          +f'</g><g id="{other}">'+"".join(kage(p,"#e2e0dc",24)for p in primitives)+'</g></defs>']
    count=z["count"]
    title=f'{k} {count}笔  参考图元{len(primitives)}'
    body.extend([label(1,13,title,R,14),label(1,28,z["reference"],D,12)])
    body.append(frame(0,32,100,100,poly(raw,D)))
    body.append(frame(102,32,100,100,"".join(kage(p,PALETTE[i%len(PALETTE)],26)for i,p in enumerate(primitives))))
    body.append(label(204,30,"稿",D,14))
    for i,(p,m,t)in enumerate(zip(g["strokes"],g["medians"],z["sequence"],strict=True)):
        body.append(strip(LEFT+i*COL,0,view(native),poly(p,D)+axis(m,COLOUR,12),i,t,D))
    yy=74
    body.append(label(204,yy+28,"原段",B))
    for i,p in enumerate(primitives):
        body.append(strip(LEFT+i*COL,yy,view(other),kage(p,B,33,True),i,f'·{p[0]}',B))
    width=max(count,len(primitives))
    yy+=74
    if s.get("official"):
        mm,_=red_masks(s["official"])
        body.extend([label(4,yy+22,"通用规范官方红墨",R),redrow(mm,yy)])
        yy+=62
    if s.get("examples"):
        names=list(s["examples"])
        for j,name in enumerate(names):
            if not all_ext and (j>0 or s.get("official")):
                break
            d=s["examples"][name]
            n=len(d["medians"])
            width=max(width,n)
            tag=prefix+"e"+str(j)
            back="".join(poly(t,"#e5e2de")for t in d["strokes"])
            body.extend([label(3,yy+24,f'{name} {n}笔',R),f'<defs><g id="{tag}">'+back+"</g></defs>"])
            for i,(p,m) in enumerate(zip(d["strokes"],d["medians"],strict=True)):
                body.append(strip(LEFT+i*COL,yy,view(tag),poly(p,R)+axis(m,"#303f53",10),i,"",R))
            yy+=74
    body.append(f'<rect x="0" y="{yy+1}" width="2550" height="2" fill="#d9d5cf"/></g>')
    return "".join(body),LEFT+COL*width,yy+5


def render(keys,q,name,all_ext,root=OUT):
    cells=[]
    w=h=0
    for k in keys:
        body,width,height=draw(k,q[k],h,all_ext,root)
        cells.append(body)
        w=max(w,width)
        h+=height
    to_png(str(root/f"plates/{name}"),cells,w,h)


def run():
    cv2.setNumThreads(1)
    q=read(OUT/"queue.json")
    (OUT/"plates").mkdir(parents=True,exist_ok=True)
    groups={}
    for prefix,keys,n,all_ext in [
        ("sheet",list(q),BATCH,False),("external",[k for k,v in q.items()if v["external"]],4,True)]:
        for i in range(0,len(keys),n):
            name=prefix+str(i//n+1)
            batch=keys[i:i+n]
            groups[name]=batch
            render(batch,q,name,all_ext)
            print(name,"".join(batch),flush=True)
    write(OUT/"plates/index.json",groups)


if __name__=="__main__":
    run()
