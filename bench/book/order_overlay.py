"""Compare published strokes with visible GF 0023 red ink in a common writing box.

This program only records local measurement evidence and comparison sheets.
Neither a candidate's provenance nor a prior review verdict enters it.
"""
import os
os.environ["SONGTI_ORDER_PRINT"]="1"
from argparse import ArgumentParser
from base64 import b64decode, b64encode
from hashlib import sha256
import math
from pathlib import Path
import zlib

import cv2
import numpy as np
from engine.outlines import parse, shape
from order_roll import BOOK, ROOT, ORDER, FINAL, digest, lookup, read, save, slot
from order_sheet import layers, paths, PALETTE


def pixels(item):
    raw=zlib.decompress(b64decode(item))
    mask=np.unpackbits(np.frombuffer(raw,np.uint8)).reshape(80,80)
    return np.column_stack(np.where(mask))[:,::-1]


def bounds(pts):
    return np.r_[pts.min(0),pts.max(0)].tolist()


def affine(pts,box):
    a,b,c,d=box
    return (pts-[a,b])/[max(c-a,1),max(d-b,1)]*100


def sample(segment,box):
    xy=affine(np.array(segment)*[1,-1],box)
    # Equal arclength weighting, independent of median point spacing.
    delta=np.hypot(*np.diff(xy,axis=0).T)
    length=np.r_[0,delta.cumsum()]
    at=np.linspace(0,length[-1],max(2,math.ceil(length[-1])+1))
    return np.column_stack([np.interp(at,length,q) for q in xy.T])


def field(points):
    img=np.ones((145,145),np.uint8)
    x,y=np.rint(points).astype(int).T+22
    img[y,x]=0
    return cv2.distanceTransform(img,cv2.DIST_L2,5)


def distances(fields,points):
    x,y=np.rint(points).astype(int).T+22
    return fields[:,y,x]


def ink_paths(segments,box):
    canvas=np.ones((145,145),np.uint8)
    for segment in segments:
        p=shape(parse(segment))
        for ring in getattr(p,"geoms",[p]):
            contours=[np.rint((affine(np.array(e.coords)*[1,-1],box)+22)*16).astype(np.int32)
                      for e in (ring.exterior,*ring.interiors)]
            cv2.fillPoly(canvas,contours,0,shift=4)
    return cv2.distanceTransform(canvas,cv2.DIST_L2,5)


def image(inks,box):
    rgb=np.full((101,101,3),253,np.uint8)
    for i,s in enumerate(inks):
        x,y=np.rint(s).astype(int).T
        layer=np.zeros((101,101),np.uint8)
        layer[y,x]=1
        hue=bytes.fromhex(PALETTE[i%len(PALETTE)][1:])[::-1]
        rgb[cv2.dilate(layer,np.ones((3,3),np.uint8))>0]=list(hue)
    return b64encode(cv2.imencode(".png",rgb)[1]).decode("ascii")


def compare(k,doc,reference):
    gf=reference["marks"]
    if not (len(doc["medians"])==len(gf)==len(reference["masks"])==len(reference["origins"])):
        raise ValueError("印刷笔数与中线数量不符 "+k)
    font=read(BOOK/f"data/font-inputs/{ord(k):x}.json")
    l,b,r,t=shape(parse(font["path"])).bounds
    box=[l,-t,r,-b]
    raw=[pixels(v)for v in reference["masks"]]
    frame=bounds(np.vstack(raw))
    inks=[affine(pts,frame) for pts in raw]
    lines=[sample(m,box) for m in doc["medians"]]
    to_line=np.stack([field(p) for p in lines])
    to_gf=np.stack([field(p) for p in inks])
    to_pen=np.stack([ink_paths([v],box) for v in doc["strokes"]])
    length=len(inks)
    gap=np.zeros((length,length))
    rows=[]
    for i,(pts,med) in enumerate(zip(inks,lines)):
        red_to_mid=distances(to_line,pts)
        mid_to_red=distances(to_gf,med)
        to_edge=distances(to_pen,pts)[i]
        # A reciprocal pairing is a visual inspection hint only.
        gap[i,:]=red_to_mid.mean(axis=1)+mid_to_red.mean(axis=1)
        if int(gf[i][6])!=len(pts):
            raise ValueError("红墨点数不符 "+k)
        num=lambda v:round(float(v),3)
        point=lambda p: list(map(num,p))
        start,end=med[0],med[-1]
        rows.append(dict(stroke=i+1,origin=reference["origins"][i],
                         red_pixels=len(pts),red_bounds=point(bounds(pts)),
                         song_bounds=point(bounds(med)),red_center=point(pts.mean(0)),
                         start=point(start),end=point(end),direction=point(end-start),
                         red_to_pen_mean=num(to_edge.mean()),red_outside_3=num((to_edge>3).mean()),
                         red_to_median=num(red_to_mid[i].mean()),
                         median_to_red=num(mid_to_red[i].mean()),
                         median_p90=num(np.quantile(mid_to_red[i],.9)),
                         median_max=num(mid_to_red[i].max()),
                         start_to_red=num(mid_to_red[i][0]),end_to_red=num(mid_to_red[i][-1])))
    contrary=[]
    for i,row in enumerate(rows):
        j=int(gap[i].argmin())
        row["nearest_song"]=j+1
        if i!=j:
            row["distance_gain"]=round(float(gap[i,i]-gap[i,j]),2)
            if j>i and int(gap[j].argmin())==i:
                contrary.append([i+1,j+1])
    return dict(page=reference["page"],red_frame=frame,song_frame=box,units="各自原墨框横纵归一为100，纵坐标向下",
                reciprocal=contrary,strokes=rows),image(inks,box)


def sheet(n,items,files):
    root=slot(n)
    ev=read(root/"evidence.json")
    hei=read(root/"heiti.json")
    stats={}
    w,h,cols=317,141,4
    content=[f'<svg xmlns="http://www.w3.org/2000/svg" width="{w*cols}" height="{h*math.ceil(len(items)/cols)}"><rect width="100%" height="100%" fill="white"/>']
    for j,(k,ref) in enumerate(items.items()):
        p=FINAL/f"glyphs/{k}.json"
        doc=read(p)
        proof,img=compare(k,doc,ref)
        proof.update(source_sha256=digest(p),page_sha256=files[ref["page"]])
        stats[k]=proof
        cells=proof["strokes"]
        peak=max(cells,key=lambda v:v["median_p90"])
        rec=" ".join(str(a)+"↔"+str(b) for a,b in proof["reciprocal"])
        content.append(f'<g transform="translate({j%cols*w},{j//cols*h})"><rect width="{w-2}" height="{h-2}" fill="#f8f8f6"/>')
        content.append(f'<text x="5" y="15" font-size="13">{j+1} {k} GF {ref["page"]} · {peak["stroke"]} ({peak["median_p90"]:.1f}) {rec}</text>')
        content.append(paths(layers(doc,range(1,len(doc["strokes"])+1)),0,17))
        x0,y0,x1,y1=proof["song_frame"]
        content.append(f'<image x="{106+x0*100/1024}" y="{17+(900+y0)*100/1024}" width="{(x1-x0)*100/1024}" height="{(y1-y0)*100/1024}" preserveAspectRatio="none" href="data:image/png;base64,{img}"/>')
        if k in hei:
            content.append(f'<image x="211" y="17" width="100" height="100" opacity=".33" href="data:image/png;base64,{hei[k]}"/>')
        for i,line in enumerate(doc["medians"]):
            pts=" ".join(f"{x},{y}" for x,y in line)
            c=PALETTE[i%len(PALETTE)]
            content.append(paths(f'<polyline points="{pts}" stroke="{c}" stroke-width="13" fill="none"/><circle cx="{line[0][0]}" cy="{line[0][1]}" r="10" fill="white" stroke="{c}" stroke-width="4"/>',211,17))
        content.append(f'<text x="4" y="132" font-size="12">{ev[k]["code"]}</text></g>')
    (root/"compare.svg").write_text("".join(content)+"</svg>")
    save(root/"red.json",stats)
    print(n,len(stats),sum(len(z["strokes"])for z in stats.values()),[(k,s["reciprocal"]) for k,s in stats.items()if s["reciprocal"]],flush=True)


if __name__=="__main__":
    ap=ArgumentParser(description=__doc__)
    ap.add_argument("batches",type=int,nargs="+")
    args=ap.parse_args()
    groups=read(ORDER)
    paper=lookup()[3]
    if read(BOOK/"visible-standard.json")["errors"]:
        raise ValueError("规范原图提取未完成")
    files={n:digest(BOOK/f"visible-standard/{n}.json") for n in {v["page"]for v in paper.values()}}
    for n in args.batches:
        sheet(n,{k:paper[k]for k in groups[n-1]},files)
