"""Place original school-standard ink and available external pen samples side by side."""
from collections import defaultdict
from pathlib import Path
from base64 import b64encode
import cv2
import numpy as np

from draft_shapes8 import OUT,BOOK,ROOT,load_source,read,write,sha,digest,external,file_key,ref
from draft_shapes8_direction import path_cell,relative
from draft_shapes6_panels import label,frame,D,R,LIGHT,poly,axis,to_png,red_masks


def red_sample(m,i):
    a=m.max(axis=0)
    out=np.full((*a.shape,3),249,np.uint8)
    out[a>0]=[222,220,211]
    out[m[i]>0]=[63,69,189]
    ok,b=cv2.imencode(".png",out)
    assert ok
    return '<image width="100" height="100" href="data:image/png;base64,'+b64encode(b.tobytes()).decode()+'"/>'


def compare(k,z,target,analogues,gf,forms,red):
    ext,raw=ref(k,z,OUT)
    g=load_source(k,z)
    marks=red_masks(ext["official"])[0] if ext["official"] else None
    records=[]
    cells=[label(0,17,k+"  上栏本轮原字与外部书写样本，下栏为相同部件参照。中线按红起绿止标注。",D,15)]
    yy=24
    for letter,pens in [(k,target),*analogues.items()]:
        primary=letter==k
        examples=(ext["examples"] if primary else forms[letter])
        official=gf.get(letter)
        native_count=z["count"]if primary else len(official["code"])
        examples={t:e for t,e in examples.items()if len(e["medians"])==native_count and t!="AnimCJK/Ko"}
        if not primary:marks=red_masks(red[letter])[0] if letter in red else None
        code=official["code"]if official else z["reference"]
        parts=[label(2,22,letter+"  "+code,R,14),label(2,40,"GF "+official["id"] if official else "附录 C",D,12)]
        parts.append(label(2,57,"原稿" if primary else "相同部件",D,13))
        names=list(examples)[:2]
        for j,t in enumerate(names):
            parts.append(label(2,85+18*j,t,D,12))
        row=dict(letter=letter,ids=pens,official=official,vectors=defaultdict(list),native=[])
        for slot,n in enumerate(pens):
            i=n-1
            x=213+slot*158
            panel=[label(2,12,str(n)+"    "+code[i],D)]
            if primary:
                panel.append(frame(0,16,100,100,poly(raw,LIGHT)+poly(g["strokes"][i],R)+axis(g["medians"][i],"#feac4d",9.5)))
                row["native"].append(relative(g["medians"][i]))
            elif marks is not None:
                panel.append('<g transform="translate(0 16)">'+red_sample(marks,i)+'</g>')
            if primary and marks is not None:
                panel.append('<g transform="translate(0 117)">'+red_sample(marks,i)+'</g>')
            for j,t in enumerate(names):
                e=examples[t]
                p,m=e["strokes"][i],e["medians"][i]
                panel.append(path_cell(101,14+j*57,56,56,p,m))
                row["vectors"][t].append(relative(m))
            parts.append(f'<g transform="translate({x} 0)">'+"".join(panel)+'</g>')
        cells.append(f'<g transform="translate(0 {yy})">'+"".join(parts)+'</g>')
        records.append(row)
        yy+=222 if primary and marks is not None else 130
    width=max(620,213+158*max(map(len,[target,*analogues.values()])))
    path=f"plates/controls-{file_key(k)}"
    to_png(str(OUT/path),cells,width,yy)
    return dict(sheet=path+".png",image_sha256=sha(OUT/(path+".png")),source_sha256=z["source_glyph_sha256"],samples=records)


def run():
    cv2.setNumThreads(1)
    plan=read(OUT/"samples.json")
    q=read(OUT/"queue.json")
    assert set(plan)<=set(q)
    roster={k:{}for a in plan.values()for k in a["analogues"]}
    ex=external(roster)
    path=ROOT/"../../vendor/gsc/汉字笔顺表_通用规范汉字8105.tsv"
    standard={}
    for row in path.read_text(encoding="utf-8-sig").splitlines()[1:]:
        r=row.split("\t")
        if len(r)>=7 and (r[3] in roster or r[3] in q):
            standard[r[3]]=dict(id=r[2],code=r[6])
    for k,z in q.items():
        assert (standard.get(k) or {}).get("code")==z["official"]
    red={}
    for f in (BOOK/"visible-standard").glob("*.json"):
        for k,t in read(f).items():
            if k in roster:red[k]=t
    samples={}
    for k,t in plan.items():
        samples[k]=compare(k,q[k],t["pens"],t["analogues"],standard,ex,red)
        print(k,samples[k]["sheet"])
    write(OUT/"analogues.json",dict(gf_sha256=sha(path),gf=standard,samples=samples,
      gf_masks={k:digest(str(t).encode())for k,t in red.items()},
      sources={k:{t:{a:e[a]for a in ["path","line","sha256"]}for t,e in z.items()}for k,z in ex.items()}))


if __name__=="__main__":
    run()
