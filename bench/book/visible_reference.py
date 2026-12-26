"""Measure the visible red ink in the printed standard, including overprints.

Read only the official table, its graphic operators and the final page image.
Operations not visible after black overpainting are not reference strokes.
Retain each mask and its page coordinates for independent visual tracing.
"""
import argparse
import base64
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import subprocess
import zlib

import cv2
import numpy as np

from order_cells import rows,PDF,ROOT,STANDARD
from order_vector import vectors,fetch,slot_centers,rings,save,digest

cv2.setNumThreads(1)
R=40


def extract(img,paint,center):
    x,y=np.rint(np.array(center)*4).astype(int)
    origin=np.array([x-R,y-R])
    roi=img[y-R:y+R,x-R:x+R]
    src,clips,offset=paint
    cover=np.ones((2*R,2*R),np.uint8)
    for i,outline in enumerate((src,*clips)):
        delta=(np.array(offset)*4 if i==0 else 0)-origin
        layers=[np.rint((p*4+delta)*16).astype(np.int32) for p in rings(outline)]
        cell=np.zeros_like(cover)
        cv2.fillPoly(cell,layers,1,shift=4)
        cover&=cell
    seen=(roi[:,:,2].astype(np.int16)-roi[:,:,1]>58).astype(np.uint8)
    layer=seen&cv2.dilate(cover,np.ones((3,3),np.uint8))
    if layer.sum()<3:
        raise ValueError(f"印刷红墨不足 {x},{y}")
    black=np.logical_and(roi[:,:,2]<127,roi[:,:,1]<97).astype(np.uint8)
    return layer,black,[int(x),int(y)]


def measure(cells):
    info=[]
    for red,_,xy in cells:
        v,u=np.where(red)
        du,dv=26-R,42-R
        coords=[round(float(x),2)for x in (u.mean()+du,v.mean()+dv,u.min()+du,v.min()+dv,
                                           u.max()+du,v.max()+dv,len(u))]
        mask=base64.b64encode(zlib.compress(np.packbits(red).tobytes())).decode("ascii")
        info.append((coords,mask,xy))
    return dict(zip(("marks","masks","origins"),zip(*info)))


def anchors(img,entries,ops):
    """Recover the pitch on unframed rows by matching recurring black ink.

    Some rows of the standard use wider spacing than their printed numbers.
    Only use a new pitch if it predicts repeated prefixes across multiple
    columns more accurately than the positions implied by the other rows.
    A stable first column is anchored by framed cells on the same page.
    """
    centers=slot_centers(entries,ops)
    first=0
    while first<len(centers):
        j=first+1
        x,y=centers[first]
        while j<len(centers) and abs(centers[j][1]-y)<1 and centers[j][0]>centers[j-1][0]:
            j+=1
        if j-first>=4 and not any(c[1] for c in ops[first:j]):
            cx,cy=round(x*4),round(y*4)
            nominal=(centers[first+1][0]-x)*4
            strip=img[cy-28:cy+28,cx-26:round(centers[j-1][0]*4)+42]
            ink=(strip[:,:,1]<140).astype(np.float32)
            def corr(pitch):
                a,b=ink[:,pitch:],ink[:,:-pitch]
                return float((a*b).sum()/max(1.,np.sqrt((a*a).sum()*(b*b).sum())))
            radius=round(nominal)
            strength,step=max((corr(i),i)for i in range(radius-9,radius+10))
            if strength>.54 and strength>corr(radius)+.15 and abs(step-nominal)>2:
                lo,hi=corr(step-1),corr(step+1)
                step=step+.5*(hi-lo)/max(2*strength-hi-lo,1e-5)
                for t in range(first+1,j):
                    centers[t]=(x+(t-first)*step/4,y)
                if j<len(centers) and centers[j][1]>y+12:
                    # Across row breaks the *first* column may have shifted
                    # as well. Match the last written prefix against the next
                    # cell containing exactly that prefix printed in black.
                    def sample(center):
                        u,v=np.rint(np.asarray(center)*4).astype(int)
                        return img[v-27:v+27,u-40:u+40]
                    old=sample(centers[j-1])
                    new=sample(centers[j])
                    src=(old[:,:,1]<120).astype(np.uint8)
                    dest=(new[:,:,2]<120).astype(np.uint8)
                    field=np.pad(dest,((0,0),(21,21)))
                    score=cv2.matchTemplate(field,src,cv2.TM_CCORR_NORMED)[0]
                    dx=int(score.argmax())-21
                    if score.max()>.50 and score.max()>score[21]+.25:
                        for t in range(first,j):
                            centers[t]=(centers[t][0]-dx/4,y)
        first=j
    return centers


def render(n,dpi=288):
    raw=subprocess.check_output(["pdftoppm","-f",str(n),"-singlefile","-r",str(dpi),str(PDF)])
    return cv2.imdecode(np.frombuffer(raw,np.uint8),cv2.IMREAD_COLOR)


def page(job):
    n,entries,out=job
    dest=out/f"{n}.json"
    if dest.is_file():
        return n,len(entries),""
    try:
        source=fetch(n,True)
        ops=list(vectors(source))
        highres=None
        if len(ops)!=sum(len(s)for _,s in entries):
            raise ValueError("印刷笔画操作数不符")
        img=render(n)
        centers=anchors(img,entries,ops)
        results={}
        i=0
        for k,slots in entries:
            parts=[]
            for _ in slots:
                try:
                    parts.append(extract(img,ops[i],centers[i]))
                except ValueError:
                    # Very thin bars may be lost to pixel rounding at 288 dpi.
                    if highres is None:
                        large=render(n,576)
                        highres=cv2.resize(large,(large.shape[1]//2,large.shape[0]//2),
                                           interpolation=cv2.INTER_AREA)
                    parts.append(extract(highres,ops[i],centers[i]))
                i+=1
            results[k]=dict(page=n,**measure(parts))
        save(dest,results)
        return n,len(entries),""
    except Exception as error:
        return n,0,str(error)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--pages",type=int,nargs="*")
    parser.add_argument("-j",type=int,default=2)
    parser.add_argument("--out",type=Path,default=ROOT/"visible-standard")
    opt=parser.parse_args()
    opt.out.mkdir(parents=True,exist_ok=True)
    by_page=defaultdict(list)
    for k,n,slots in rows():
        if not opt.pages or n in opt.pages:
            by_page[n].append((k,slots))
    errors={}
    count=0
    with ProcessPoolExecutor(max_workers=opt.j) as pool:
        for n,size,error in pool.map(page,[(n,sub,opt.out) for n,sub in by_page.items()]):
            count+=size
            if n%50==0 or error:
                print(n,count,error,flush=True)
            if error:
                errors[n]=error
    save(opt.out.with_suffix(".json"),dict(pdf_sha256=digest(PDF),tsv_sha256=digest(STANDARD),
         checker=digest(Path(__file__)),errors=errors,characters=count))
    print(count,len(errors),flush=True)


if __name__=="__main__":
    main()
