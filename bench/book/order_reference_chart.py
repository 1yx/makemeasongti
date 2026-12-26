"""Keep each per-stroke GF 0023 cell together with the exact external Kai trace."""
import os
os.environ["SONGTI_ORDER_QUAD"]="1"
from argparse import ArgumentParser
import base64
from collections import defaultdict
import subprocess
import cv2
import numpy as np
from order_cells import PDF, rows
from order_roll import BOOK, ROOT, FINAL, ORDER, read, save, slot
from order_sheet import PALETTE, layers, paths


def official(wanted):
    pages=defaultdict(dict)
    for k,n,anchors in rows(wanted):
        pages[n][k]=anchors
    directory=ROOT/"gf"
    directory.mkdir(exist_ok=True)
    marks={}
    for n,items in pages.items():
        image=None
        for k,anchors in items.items():
            path=directory/f"{k}.png"
            marks[k]=dict(file=str(path),page=n,slots=anchors)
            if path.exists():
                continue
            if image is None:
                raw=subprocess.check_output(["pdftoppm","-f",str(n),"-singlefile","-r","288",str(PDF)])
                image=cv2.imdecode(np.frombuffer(raw,np.uint8),cv2.IMREAD_COLOR)
            cells=[]
            for y,x,_ in anchors:
                u,v=round(x*4),round(y*4)
                cells.append(image[v-89:v+17,u-29:u+30])
            if not cv2.imwrite(str(path),np.concatenate(cells,axis=1)):
                raise OSError(path)
    save(ROOT/"gf.json",marks)


def pen(kai,focus):
    items=[]
    for i,line in enumerate(kai,1):
        pts=" ".join(f"{x},{y}"for x,y in line)
        c=PALETTE[(i-1)%len(PALETTE)] if not focus or i in focus else "#bbbbbb"
        items.append(f'<polyline points="{pts}" stroke="{c}" stroke-width="16" fill="none"/>'
                     f'<circle cx="{line[0][0]}" cy="{line[0][1]}" r="13" fill="white" stroke="{c}" stroke-width="6"/>')
    return "".join(items)


def sheet(n,alerts,annex):
    folder=slot(n)
    keys=read(ORDER)[n-1]
    refs=read(folder/"kai.json")
    evidence=read(folder/"evidence.json")
    hei=read(folder/"heiti.json")
    w,h,cols=314,150,4
    svg=[f'<svg xmlns="http://www.w3.org/2000/svg" width="{w*cols}" height="{h*((len(keys)+cols-1)//cols)}"><rect width="100%" height="100%" fill="white"/>']
    for j,k in enumerate(keys):
        g=read(FINAL/f"glyphs/{k}.json")
        focus=sorted({i for z in alerts[k]["issues"] for i in z["strokes"]})
        if len(g["medians"])!=len(refs[k]["medians"]):
            focus=[]
        ids=focus or range(1,len(g["medians"])+1)
        native=read(BOOK/f"data/font-inputs/{ord(k):x}.json")["path"]
        code=evidence[k]["code"]
        gf=evidence[k]["page"]
        annex_row=annex.get(k)
        tag=f"GF {gf}" if gf else f"C {annex_row['page']}"
        source="MMH" if refs[k]["source"]=="Make Me a Hanzi" else refs[k]["source"].split("/")[-1]
        numbers=",".join(map(str,focus))
        svg.append(f'<g transform="translate({j%cols*w},{j//cols*h})"><rect width="{w-2}" height="{h-2}" fill="#f8f8f6"/>'
                   f'<text x="4" y="16" font-size="13">{k} {source} {len(g["medians"])}/{len(refs[k]["medians"])} {numbers}</text>')
        svg.append(paths(f'<path d="{native}" fill="#d7d7d7"/>'+layers(g,ids),0,23))
        svg.append(paths(pen(refs[k]["medians"],focus),105,23))
        if k in hei:
            svg.append(f'<image href="data:image/png;base64,{hei[k]}" x="210" y="23" width="100" height="100" opacity=".45"/>')
        svg.append(paths(layers(g,range(1,len(g["medians"])+1)),210,23))
        svg.append(f'<text x="4" y="139" font-size="13">{tag}  {code}</text></g>')
    (folder/"compare.svg").write_text("".join(svg)+"</svg>")


if __name__=="__main__":
    ap=ArgumentParser(description=__doc__)
    ap.add_argument("--gf",action="store_true")
    args=ap.parse_args()
    alerts=read(FINAL/"alerts.json")
    annex=read(BOOK/"annex-c.json")["rows"]
    for n in range(1,len(read(ORDER))+1):
        sheet(n,alerts,annex)
    if args.gf:
        official(alerts)
