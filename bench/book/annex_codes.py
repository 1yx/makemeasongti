"""Read the scanned tables of GB/T 25741–2010 Annex C.

All character identifiers and stroke codes are read from separate columns.
Recognise digits from serial number cells, and hex letters from OCR strings
whose *two* identifiers agree. No target stroke data are used for training.
Input: poppler pdfimages -png and pdftotext -layout on the same scan.
"""
import argparse
from collections import Counter,defaultdict
import hashlib
import json
from pathlib import Path
import re

import cv2
import numpy as np

cv2.setNumThreads(1)
PITCH=9.46
ALPHABET="0123456789ABCDEF"


def runs(signal):
    t=np.flatnonzero(signal)
    if not len(t):
        return []
    return [(int(r[0]),int(r[-1])) for r in np.split(t,np.where(np.diff(t)>1)[0]+1)]


def page(folder,n):
    x=cv2.imread(str(folder/"annex-c"/f"page-{n-1:03}.png"),0)
    if x is not None and x.shape==(1763,1248):
        x=x[:,1:1246]
    if x is None or x.shape[1]!=1245 or x.shape[0]<1761:
        raise ValueError(f"图版 {n} 尺寸不是 1245×1761")
    return x


def panels(im,n):
    # Page 317 switches to wrapped stroke codes partway down the left
    # column. Rows use two lines after that, with longer cells on page 323.
    for side,x in enumerate([146,627]):
        ink=(im[:,x:x+469]<172).sum(1)
        lines=[(a+b)/2 for a,b in runs(ink>285)][1:]
        count=36 if n==1 else 43 if n<=316 else (38 if n==317 and side==0 else 18 if n==323 else 27)
        if len(lines)!=count+1:
            # Weak horizontal rules (e.g. at y=704 on plate 317). Look for
            # an actual line near the location implied by the adjacent rows.
            good=[lines[0]]
            while len(good)<count:
                dy=30.75 if n<317 or (n==317 and not side and len(good)<=29) else 49.9
                y=round(good[-1]+dy)
                ys=y-4+np.argmax(ink[y-4:y+5])
                if ink[ys]<110:
                    raise ValueError((n,side,y,int(ink[ys]),"缺少行线"))
                good.append(float(ys))
            lines=[*good,lines[-1]]
        if min(np.diff(lines))<27 or max(np.diff(lines))>103:
            raise ValueError((n,side,lines))
        yield side,lines


def identifiers(text):
    # Training labels for A-F only, never used to fill result fields.
    out={}
    for line in text.splitlines():
        m=re.match(r"\s*(\d{1,5})\s",line)
        if m is None:
            continue
        pairs=re.findall(r"\b([A-F0-9]{4}|[A-F0-9]{8})\s+(0[A-F0-9]{4})\b",line)
        if not pairs:
            continue
        gb,cp=pairs[0]
        try:
            if chr(int(cp,16)).encode("gb18030").hex().upper()==gb:
                out[int(m.group(1))]=(gb,cp)
        except (UnicodeError,ValueError):
            continue
    return out


def boxes(image,x,y,count,start=False,pitch=PITCH):
    xx=np.rint(x+pitch*(np.arange(count)-(0 if start else (count-1)/2))).astype(int)
    yy=round(y)
    return image[yy-9:yy+10,xx[:,None]+np.arange(-5,6)[None,:]].transpose(1,0,2)


def region(side):
    shift=483.5*side
    return np.array([165.65,238.3,259.78,515.25,588.1])+shift


def gray(a):
    return np.clip((247-a.astype(np.float32))/164,0,1)


def train(root,labels):
    chars=defaultdict(list)
    for n in range(2,315,7):
        img=page(root,n)
        sn=73+(n-2)*86
        for side,ys in panels(img,n):
            s,_,_,g,u=region(side)
            for a,b in zip(ys,ys[1:]):
                y=(a+b)/2+.6
                t=str(sn)
                for name,box in zip(t,boxes(img,s,y,len(t))):
                    chars[name].append(box)
                if side==0 and sn in labels:
                    gb,cp=labels[sn]
                    for name,box in [*zip(gb,boxes(img,g,y,len(gb))),*zip(cp,boxes(img,u,y,5))]:
                        chars[name].append(box)
                sn+=1
    print("serial and hex labels",[(k,len(chars[k]))for k in ALPHABET],flush=True)
    rng=np.random.default_rng(12)
    def codebook(samples):
        data=norm(gray(np.stack(samples))[:,1:-1,1:-1])
        k=12
        vec=data[rng.choice(len(data),k,replace=False)]
        for _ in range(12):
            group=np.argmax(data@vec.T,axis=1)
            vec=norm(np.array([data[group==i].mean(0) if np.any(group==i)
                              else vec[i] for i in range(k)]))
        return vec
    return np.stack([codebook(chars[k])for k in ALPHABET])

def norm(a):
    a=a.reshape((len(a),-1))
    return a/np.maximum(np.linalg.norm(a,axis=1,keepdims=True),1e-6)


def score(raw,model,limit=16):
    z=norm(gray(np.array(raw))[:,1:-1,1:-1])
    refs=model[:limit]
    score=(z@refs.reshape((-1,z.shape[1])).T).reshape((len(z),limit,-1))
    return score.max(2)

def recognize(raw,model,allowed=ALPHABET):
    values=score(raw,model,len(allowed) if allowed[0]=='0' else 6)
    if allowed[0]!='0':
        values=values[:,1:]
    best=np.argsort(values,axis=1)[:,-2:]
    labels=np.array(list(allowed))[best[:,1]]
    v=values[np.arange(len(labels)),best[:,1]]
    margin=v-values[np.arange(len(labels)),best[:,0]]
    return labels,v,margin


def split_rows(im,n,sn):
    items=[]
    for side,ys in panels(im,n):
        sx,cx,dx,gx,ux=region(side)
        for a,b in zip(ys,ys[1:]):
            y=(a+b)*.5+.6 if not 54<b-a<63 else a+25.5
            # Derive the vertical centre from the printed serial. The last
            # row in one column can have blank space below the text.
            if b-a>88:
                lo,hi=round(a)+3,round(b)-2
                ink=(im[lo:hi,round(sx)-21:round(sx)+22]<190).sum(axis=1)
                groups=[(j,i) for i,j in runs(ink>1) if j-i>=7]
                if len(groups)==1:
                    y=lo+sum(groups[0])/2+.4
            gb8=(im[round(y)-6:round(y)+7,round(gx)-37:round(gx)-24]<154).sum()>5
            sideink=im[round(y)-6:round(y)+7,round(cx)-8:round(cx)+9]
            count=2 if max((sideink[:,:4]<160).sum(),(sideink[:,-4:]<160).sum())>3 else 1
            items.append(dict(page=n,side=side,serial=sn,y=float(y),limits=[a,b],
                              seq=boxes(im,sx,y,len(str(sn))),
                              ct=boxes(im,cx,y,count),
                              gb=boxes(im,gx,y,8 if gb8 else 4),cp=boxes(im,ux,y,5)))
            sn+=1
    return items


def resolve(gb,cp):
    """Use the two printed encodings as independent checks on the scan.

    Compare only characters nominated by one or both data cells. A weak
    match is recorded, not forced into the trusted set.
    """
    alphabet=np.array(list(ALPHABET))
    hypotheses={}
    def propose(field):
        ranking=field.argsort(axis=1)[:,::-1]
        digits=alphabet[ranking[:,0]]
        yield "".join(digits)
        for i in range(len(digits)):
            cur=digits.copy()
            for col in ranking[i,1:3]:
                if field[i,col]+.19<field[i].max():
                    break
                cur[i]=ALPHABET[col]
                yield "".join(cur)
    def consider(ch):
        if len(ch)!=1 or ch in hypotheses:
            return
        u=format(ord(ch),"05X")
        g=ch.encode("gb18030").hex().upper()
        if len(u)!=5 or len(g)!=len(gb) or ord(ch)<0x2e80:
            return
        values=[scores[i,int(t,16)] for scores,label in ((gb,g),(cp,u))
                for i,t in enumerate(label)]
        hypotheses[ch]=(sum(values),min(values),g,u)
    for text in propose(gb):
        try:
            consider(bytes.fromhex(text).decode("gb18030"))
        except (UnicodeError,ValueError):
            pass
    for text in propose(cp):
        try:
            consider(chr(int(text,16)))
        except (UnicodeError,ValueError):
            pass
    if not hypotheses:
        return None
    rank=sorted(hypotheses.items(),key=lambda b:-b[1][0])
    ch,(total,minv,g,u)=rank[0]
    cost=float(gb.max(1).sum()+cp.max(1).sum()-total)
    margin=float(total-rank[1][1][0]) if len(rank)>1 else 1.
    return dict(dual=ch,g=g,u=u,loss=round(cost,4),margin=round(margin,4),worst=round(float(minv),4),
                confident=bool((cost<.22 and minv>.67 and margin>.045) or (cost<.0001 and minv>.60)))

def scan(root,n,sn,model):
    im=page(root,n)
    rows=split_rows(im,n,sn)
    if n==323:
        # The last plate uses a slightly displaced grid. Select its row
        # alignment from the printed serial number, independent of stroke
        # codes, without resampling the scans.
        for row in rows:
            sx,cx,dx,gx,ux=region(row["side"])
            text=str(row["serial"])
            candidates=[]
            for x_shift in (0,.55,-.55,1.):
                for y_shift in (0,1,-1):
                    y=row["y"]+y_shift
                    part=boxes(im,sx+x_shift,y,len(text))
                    scores=score(part,model,10)
                    candidates.append((sum(scores[i,int(t)] for i,t in enumerate(text)),x_shift,y))
            _,shift,y=max(candidates)
            row.update(y=y,seq=boxes(im,sx+shift,y,len(text)),
                       ct=boxes(im,cx+shift,y,len(row["ct"])),gb=boxes(im,gx+shift,y,len(row["gb"])),
                       cp=boxes(im,ux+shift,y,5))
    dual=score(np.concatenate([r[key] for r in rows for key in ["gb","cp"]]),model)
    pos=0
    for r in rows:
        mid=pos+len(r["gb"])
        r["match"]=resolve(dual[pos:mid],dual[mid:mid+5])
        pos=mid+5
    for key,allowed in [('seq',ALPHABET[:10]),('ct',ALPHABET[:10]),('gb',ALPHABET),('cp',ALPHABET)]:
        chars,confidence,margin=recognize(np.concatenate([r[key] for r in rows]),model,allowed)
        index=0
        for row in rows:
            end=index+len(row[key])
            row[key]="".join(chars[index:end])
            row[key+"_score"]=[round(float(confidence[index:end].min()),4),round(float(margin[index:end].min()),4)]
            index=end
    samples=[]
    for row in rows:
        x=region(row["side"])[2]
        a,b=row["limits"]
        nr=int(row["ct"])
        # For diagnostics do not index another row with a bad count.
        nr=max(1,min(nr,24 if b-a<40 else 52))
        row["n"]=nr
        width=24 if nr==24 else 23
        wrapped=-(-nr//width)
        for i in range(wrapped):
            y=row["y"]+(i-(wrapped-1)/2)*24.9
            length=min(nr-i*width,width)
            pitch=9.02 if width==24 else 9.435
            if n>=317 or nr==24:
                # Find the baseline and the origin of a full line by average
                # ink/template agreement. No expected stroke is supplied.
                options=[boxes(im,x+dx,y+dy,length,True,pitch)
                         for dx in (0.,-.5,.5,1.) for dy in (-2,-1,0,1,2)]
                trial=score(np.concatenate(options),model,6)[:,1:]
                quality=trial.max(1).reshape((len(options),length)).mean(1)
                samples.append(options[quality.argmax()])
            else:
                samples.append(boxes(im,x,y,length,True,pitch))
    labels,v,m=recognize(np.concatenate(samples),model,"12345")
    pos=0
    for row in rows:
        end=pos+row["n"]
        row["code"]="".join(labels[pos:end])
        row["quality"]=[round(float(v[pos:end].min()),4),round(float(m[pos:end].min()),4)]
        row["char"]=chr(int(row["cp"],16)) if int(row["cp"],16)<0x110000 else None
        try:
            row["verified"]=row["char"].encode("gb18030").hex().upper()==row["gb"]
        except (UnicodeError,AttributeError):
            row["verified"]=False
        pos=end
    return rows


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("root",type=Path)
    parser.add_argument("--sample",action="store_true")
    opt=parser.parse_args()
    root=opt.root
    text=(root/"gbt-25741-2010-annex-c.txt").read_text()
    labels=identifiers(text)
    model=train(root,labels)
    out=[]
    for n in ([1,2,38,80,100,138,220,316,317,318,322,323] if opt.sample else range(1,324)):
        first=(1 if n==1 else 73+(n-2)*86 if n<=317 else 27228+(n-318)*54)
        rows=scan(root,n,first,model)
        if opt.sample or n%30==1:
            print(n, len(rows),sum(str(r["serial"])!=r["seq"]for r in rows),
                  sum(not (r["match"]and r["match"]["confident"]) for r in rows), Counter(r["ct"] for r in rows).most_common(5),
                  sum(r["quality"][1]<.03 for r in rows),flush=True)
        out+=rows
    name="sample" if opt.sample else "full"
    (root/f"codes-{name}.json").write_text(json.dumps(out,ensure_ascii=True,separators=(",",":")))
    print("rows",len(out),"serial discrepancies",sum(str(r["serial"])!=r["seq"]for r in out),
          "unverified",sum(not (r["match"]and r["match"]["confident"]) for r in out),flush=True)


if __name__=="__main__":
    main()
