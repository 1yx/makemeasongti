"""External-only panels for review prior to opening the Song inventory."""
from base64 import b64encode
from html import escape
from itertools import chain
import math
import subprocess
from pathlib import Path
import cv2
import numpy as np
from draft_shapes9 import OUT,read,write,sig,file_key,external,b64decode,zlib

cv2.setNumThreads(1)
D="#1b3855";B="#008279";R="#b34139";LIGHT="#e7e3db"
PAL=["#c84243","#106686","#6e499f","#cb6816","#357e41","#933569"]


def text(x,y,s,size=13,c=D):
    return f'<text x="{x}" y="{y}" font-size="{size}" fill="{c}">{escape(str(s))}</text>'


def frame(x,y,w,body):
    return (f'<svg x="{x}" y="{y}" width="{w}" height="{w}"><rect width="{w}" height="{w}" fill="#fcfbf8"/>'
            f'<g transform="translate(0 {w*7/8}) scale({w/1024} {-w/1024})">'+body+'</g></svg>')


def ink(p,c):
    return f'<path fill="{c}" fill-rule="evenodd" d="{escape(p)}"/>'


def axis(m,col,w=10,dots=True):
    s=" ".join(f"{x},{y}"for x,y in m)
    body=f'<polyline stroke="{col}" stroke-width="{w}" points="{s}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'
    if dots:
        for p,c in [(m[0],R),(m[-1],B)]:
            body+=f'<circle cx="{p[0]}" cy="{p[1]}" r="{w*1.68}" fill="{c}"/>'
    return body


def png(path,body,w,h):
    path.parent.mkdir(exist_ok=True,parents=True)
    txt=(f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}"><rect width="100%" height="100%" fill="white"/>'
        f'<g font-family="sans-serif">{"".join(body)}</g></svg>')
    path.with_suffix(".svg").write_text(txt)
    subprocess.run(["node","--input-type=module","-e","""
import {chromium} from 'playwright'
const b=await chromium.launch()
try {
 const p=await b.newPage({viewport:{width:Number(process.argv[2]),height:Number(process.argv[3])}})
 await p.goto('file://'+process.argv[1]+'.svg')
 await p.screenshot({path:process.argv[1]+'.png'})
}finally{await b.close()}
""",str(path.resolve()),str(w),str(h)],check=True)


def official_ink(k,i,x,y):
    z=external(k)["red"]
    layers=np.array([np.unpackbits(np.frombuffer(zlib.decompress(b64decode(s)),np.uint8)).reshape(80,80)for s in z["masks"]])
    a=np.full((80,80,3),249,np.uint8)
    a[layers.max(axis=0)>0]=[220,220,215]
    a[layers[i]>0]=[26,61,193]
    ok,b=cv2.imencode(".png",a)
    assert ok
    enc=b64encode(b.tobytes()).decode()
    return f'<image x="{x}" y="{y}" width="122" height="122" href="data:image/png;base64,{enc}"/>'


def direct(q):
    assert sig(OUT/q["path"])==q["sha256"]and sig(OUT/q["origin"])==q["origin_sha256"]
    return read(OUT/q["path"]),read(OUT/q["origin"])


def drawing(k,q):
    g,provenance=direct(q)
    ext=external(k)
    prim=ext["kage"]["segments"]
    title=f'{k}  U+{ord(k):04X}    {q["count"]} 笔    {q["code"]}     {q["method"]}    {provenance["ids"]["ids"]}'
    pieces=[text(10,20,title,17)]
    slots=provenance["slots"]
    native="".join(ink(p,LIGHT)for p in g["strokes"])
    badg="".join(axis(p[-1],"#e5e1d9",24,False)for p in prim)
    pieces.extend(['<defs><g id="native">'+native+'</g><g id="seg">'+badg+'</g></defs>'])
    main="".join(ink(p,D)for p in g["strokes"])
    seq="".join(ink(p,PAL[i%len(PAL)])for i,p in enumerate(g["strokes"]))
    axes="".join(axis(m,PAL[i%len(PAL)],12)for i,m in enumerate(g["medians"]))
    source="".join(axis(u[-1],PAL[i%len(PAL)],12)for i,u in enumerate(prim))
    for i,(tag,p)in enumerate([("整字",main),("分笔",seq),("外部轨迹",axes),("原段，未按笔顺排",source)]):
        pieces.extend([frame(8+i*188,30,178,p),text(10+i*188,224,tag)])
    others=external(slots[0]["char"])["examples"]if q["method"]in ("canonical","external")else {}
    for j,(name,v)in enumerate(others.items()):
        body="".join(ink(p,PAL[i%len(PAL)])for i,p in enumerate(v["strokes"]))
        if j>3:break
        pieces.extend([frame(770+j*164,34,157,body),text(772+j*164,210,f'{name} {len(v["strokes"])} 笔',12)])
    y0=249
    if not others:pieces.append(text(768,72,"逐笔中列为对应 GF 原页，右列为完整字的原段。"))
    else:pieces.append(text(768,233,"逐笔右列为其他实样，仅展示笔数相同者。"))
    for i,(p,m,t)in enumerate(zip(g["strokes"],g["medians"],slots,strict=True)):
        xx=(i%4)*362
        yy=y0+(i//4)*160
        label=f'{i+1}   码 {q["code"][i]}     {t["char"]} {t["slot"]}    '+t["method"]
        if t.get("kage_segments"):label+="    段 "+"/".join(map(str,t["kage_segments"]))
        line=[text(0,15,label,12),frame(1,24,124,'<use href="#native"/>'+ink(p,D)+axis(m,"#edac38",11))]
        if t.get("kage_segments"):
            line.append(official_ink(t["char"],t["slot"]-1,122,24))
            sel="".join(axis(prim[a-1][-1],D,22)for a in t["kage_segments"])
            line.append(frame(242,24,115,'<use href="#seg"/>'+sel))
        else:
            candidates=[(a,v)for a,v in others.items()if t["method"]!=a and len(v["medians"])==len(slots)]
            for j,(a,v)in enumerate(candidates[:2]):
                shadow="".join(ink(path,LIGHT)for path in v["strokes"])
                line.append(frame(126+116*j,24,115,shadow+ink(v["strokes"][i],D)+axis(v["medians"][i],"#f7b147",11)))
        pieces.append(f'<g transform="translate({xx} {yy})">'+"".join(line)+'</g>')
    f=OUT/f"plates/external-{file_key(k)}"
    png(f,pieces,1450,y0+math.ceil(len(slots)/4)*160)
    return dict(path=str(f.with_suffix(".png").relative_to(OUT)),sha256=sig(f.with_suffix(".png")),raw=q["sha256"])


if __name__=="__main__":
    refs=read(OUT/"index.json")
    by_char={k:drawing(k,q)for k,q in refs.items()}
    print("external sheets",len(by_char))
    write(OUT/"external-sheets.json",by_char)
