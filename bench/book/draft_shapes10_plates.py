"""Show the new external drawing, each original piece and the guiding sample."""
from collections import Counter
from functools import lru_cache
from math import ceil
from draft_shapes9 import OUT,read,write,sig,external,file_key
from draft_shapes9_plates import D,B,R,LIGHT,PAL,text,ink,frame,png,direct,axis,official_ink


def layout(k,v):
    g,src=direct(v)
    ext=external(k)
    n=v["count"]
    orig=ext["kage"]["segments"]
    scene=[text(4,20,f"{k}   U+{ord(k):04X}    {n} 笔   {v['code']}   逐笔栏依次呈现组装位置、官方红墨、独立简中引导样本。",17)]
    parts=[]
    seen=set()
    for r in src["slots"]:
        if r["part"]not in seen:
            parts.append(r)
            seen.add(r["part"])
    native="".join(ink(p,LIGHT)for p in g["strokes"])
    scene.extend(['<defs><g id="native">'+native+'</g></defs>'])
    views=[
        ("外部整字","".join(ink(p,D)for p in g["strokes"])),
        ("逐笔","".join(ink(p,PAL[i%len(PAL)])for i,p in enumerate(g["strokes"]))),
        ("外部参照中线","".join(axis(m,PAL[i%len(PAL)],9)for i,m in enumerate(g["medians"]))),
        ("外部骨架，仅用于部件分区","".join(axis(p[-1],D,18,False)for p in orig))]
    for piece in parts:
        parent=external(piece["char"])
        z=parent["examples"][piece["method"]]
        first=piece["slot"]-1
        stop=first+sum(a["part"]==piece["part"]for a in src["slots"])
        shape="".join(ink(p,D if first<=i<stop else LIGHT)for i,p in enumerate(z["strokes"]))
        views.append((f'{piece["char"]} {first+1} – {stop}',shape))
    for name,s in ext["examples"].items():
        if len(s["strokes"])==n and len(views)<8:
            views.append((name,"".join(ink(p,D)for p in s["strokes"])))
    for j,(label,p)in enumerate(views):
        scene.extend([frame(4+182*j,27,172,p),text(4+182*j,220,label,12)])
    for i,(p,m,r)in enumerate(zip(g["strokes"],g["medians"],src["slots"],strict=True)):
        x=(i%4)*367
        y=237+(i//4)*152
        j=r["slot"]-1
        tag={"gf":"GF 印刷","primitive":"独立原段，轮廓示意","external":"简中原样"}[r["basis"]]
        raw=external(r["char"])["examples"][r["method"]]
        panel=[text(4,15,f'{i+1}    码{v["code"][i]}    {r["char"]} {j+1}    部件 {r["part"]}    {tag}',12),
               frame(0,23,123,'<use href="#native"/>'+ink(p,D)+axis(m,"#f6ac37",10))]
        if "serial"in r:
            panel.append(official_ink(r["char"],j,123,22))
        else:
            panel.append(text(147,75,"无此 GF 单格",11))
        shade="".join(ink(s,LIGHT)for s in raw["strokes"])
        panel.append(frame(245,23,120,shade+ink(raw["strokes"][j],D)+axis(raw["medians"][j],"#edb72b",11)))
        scene.append(f'<g transform="translate({x} {y})">'+"".join(panel)+"</g>")
    f=OUT/f"plates/external-{file_key(k)}"
    png(f,scene,1470,239+152*ceil(n/4))
    return dict(path=str(f.with_suffix(".png").relative_to(OUT)),sha256=sig(f.with_suffix(".png")),raw=v["sha256"])


if __name__=="__main__":
    docs={k:layout(k,z)for k,z in read(OUT/"index.json").items()}
    print("reference sheets",len(docs))
    write(OUT/"external-sheets.json",docs)
