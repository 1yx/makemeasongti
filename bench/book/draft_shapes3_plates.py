"""Local evidence at page size, two sequence frames, and a magnified join."""
from html import escape
from math import ceil
import json
from pathlib import Path
from shapely.geometry import LineString
from shapely.ops import unary_union

from draft_shapes3 import BOOK,OUT,ROOT,read,write,digest,file_key
from draft_shapes_plates import load_source
from draft_draw import to_png
from engine.outlines import parse,shape
from engine.quad_audit import references


R="#b74443"
B="#00777b"
D="#132f46"
LIGHT="#e6e4de"


def poly(s,c):
    return f'<path fill="{c}" fill-rule="evenodd" d="{escape(s)}"/>'


def axis(m,c,w=6):
    pts=" ".join(f"{x},{y}" for x,y in m)
    return (f'<polyline fill="none" stroke="{c}" stroke-width="{w}" points="{pts}"/>'
        f'<circle cx="{m[0][0]}" cy="{m[0][1]}" r="{1.55*w}" fill="#a83231"/>'
        f'<circle cx="{m[-1][0]}" cy="{m[-1][1]}" r="{1.55*w}" fill="#0a9780"/>')


def zoom(raw,g,ii,jj,x,y):
    paths=[shape(parse(g["strokes"][i])) for i in (ii,jj)]
    both=paths[0].intersection(paths[1])
    if both.is_empty:
        both=paths[0].intersection(paths[1].buffer(3.5))
    fallback=both.is_empty
    if fallback:
        both=unary_union(paths)
    l,b,r,t=both.bounds
    cx,cy=(l+r)/2,(b+t)/2
    scale=min(1.42,127/max(108,r-l+60,t-b+60))
    union=poly(raw,D)
    a,c=(poly(g["strokes"][i],color) for i,color in ((ii,R),(jj,B)))
    overlap=(a+f'<g opacity=".72">{c}</g>')
    parts=[union,overlap,a+axis(g["medians"][ii],"#f2b654",1.5/scale),
           c+axis(g["medians"][jj],"#f2b654",1.5/scale)]
    images=[]
    for j,svg in enumerate(parts):
        images.append(f'<svg x="{x+154*j}" y="{y}" width="152" height="143">'
            f'<rect width="152" height="142" fill="#faf9f6"/>'
            f'<g transform="translate(76 73) scale({scale} {-scale}) translate({-cx} {-cy})">'
            +poly(raw,LIGHT)+svg+'</g></svg>')
    return "".join(images),dict(area=round(paths[0].intersection(paths[1]).area,4),disjoint=fallback)


def panel(k,raw,g,kai,mask,labels,i,j,y):
    h=f"{k}  {i+1}{labels[i][0]} / {j+1}{labels[j][0]}"
    base=f'<rect width="1488" y="{y}" height="166" fill="#f8f7f4"/>'
    base+=f'<text x="5" y="{y+16}" font-size="13" fill="#8b3527" font-weight="bold">{h}</text>'
    entries=[]
    def scaled(s):
        return '<g transform="translate(0 87.5) scale(.09765625 -.09765625)">'+s+'</g>'
    entries.append(scaled(poly(raw,D)))
    if mask:
        entries.append(f'<image href="data:image/png;base64,{mask}" width="100" height="100"/>')
    else:
        entries.append('<text y="40">无黑体</text>')
    if kai:
        p=""
        for n,m in enumerate(kai):
            color=R if n==i else B if n==j else "#cac4b8"
            p+=f'<polyline fill="none" points="'+" ".join(f"{x},{z}" for x,z in m)+f'" stroke="{color}" stroke-width="15"/>'
        entries.append(scaled(p))
    else:
        entries.append(f'<text font-family="Kaiti SC, STKaiti, serif" font-size="94" x="3" y="84" fill="#203948">{k}</text>')
    for n in (i,j):
        matter="".join(poly(g["strokes"][p],D) for p in range(n+1))
        entries.append(scaled(matter))
    joined=poly(raw,LIGHT)+poly(g["strokes"][i],R)+f'<g opacity=".79">{poly(g["strokes"][j],B)}</g>'
    entries.append(scaled(joined))
    for n in (i,j):
        entries.append(scaled(poly(g["strokes"][n],D)+axis(g["medians"][n],"#e8ae45",7)))
    caps=["文津","黑体","楷体轨迹" if kai else "系统楷体",f"写到{i+1}",f"写到{j+1}","交会",f"{i+1}笔",f"{j+1}笔"]
    for pos,(s,label) in enumerate(zip(entries,caps)):
        x=4+pos*108
        base+=f'<svg x="{x}" y="{y+29}" width="100" height="100"><rect width="100" height="100" fill="#fff"/>{s}</svg>'
        base+=f'<text x="{x+2}" y="{y+148}" font-size="11" fill="#29414a">{label}</text>'
    z,info=zoom(raw,g,i,j,868,y+12)
    return base+z,info


def run():
    q=read(OUT/"queue.json")
    table=read(BOOK/"data/catalog.json")["characters"]
    native=read(BOOK/"input.json")
    keys=list(q)
    kai,masks=references("".join(keys))
    target=OUT/"plates"
    target.mkdir(exist_ok=True)
    slots=[(k,pair) for k,row in q.items() for pair in row["pairs"]]
    index={}
    for off in range(0,len(slots),8):
        frames=[]
        name=f"end{off//8+1}"
        for slot,(k,pair) in enumerate(slots[off:off+8],1):
            i,j=pair
            meta=q[k]
            g=load_source(k,meta)
            labels=table[k]["sequence"]
            font=BOOK/f"data/font-inputs/{ord(k):x}.json"
            raw=read(font)["path"]
            assert len(g["strokes"])==len(g["medians"])==len(labels)
            a=kai.get(k)
            direct=a if a and len(a)==len(labels) else None
            mask=masks.get(k)
            part,info=panel(k,raw,g,direct,mask,labels,i-1,j-1,(slot-1)*168)
            frames.append(part)
            rec=index.setdefault(k,dict(source_glyph_sha256=meta["source_glyph_sha256"],
                font_sha256=digest(font.read_bytes()),kai_available=bool(direct),
                heiti_available=bool(mask),kai_count=len(a) if a else None,
                catalog=table[k]["code"],official=native[k].get("official"),
                inspected=meta["affected"],panels=[]))
            rec["panels"].append(dict(sheet=name+".png",slot=slot,pair=pair,**info))
        to_png(str(target/name),frames,1488,168*len(frames))
    write(target/"index.json",index)


if __name__=="__main__":
    run()
