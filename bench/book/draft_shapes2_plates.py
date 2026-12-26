"""Render targeted stroke contacts from bound sources. Never assign verdicts."""
import math
from html import escape
from draft_shapes2 import BOOK, ROOT, OUT, read, write, digest, progress
from draft_shapes_plates import load_source, closest
from draft_draw import PALETTE, to_png
from engine.outlines import parse,shape


def cell(key,g,raw,labels,ids,neighbors,tx,ty):
    slots=ids+neighbors
    count=math.ceil(len(slots)/2)
    panes=[f'<g transform="translate({tx} {ty})"><rect width="516" height="{171*count-3}" fill="#faf9f6"/>']
    panes.append(f'<text x="6" y="13" fill="#16354a" font-size="13" font-weight="bold">{escape(key)} · {len(g["strokes"])}笔</text>')
    panes.append(f'<g transform="translate(2 127) scale(.09765625 -.09765625)"><path d="{raw}" fill="#143245" fill-rule="evenodd"/></g>')
    panes.append('<g transform="translate(104 127) scale(.09765625 -.09765625)">')
    for j,s in enumerate(g["strokes"]):
        color=PALETTE[j%len(PALETTE)]
        panes.append(f'<path d="{escape(s)}" fill="{color}" fill-opacity=".87" stroke="white" stroke-width="2.8" fill-rule="evenodd"/>')
    panes.append('</g>')
    for offset,j in enumerate(slots,2):
        name=escape(labels[j-1][0])
        path=escape(g["strokes"][j-1])
        line=g["medians"][j-1]
        trace=" ".join(f"{x},{y}" for x,y in line)
        x,y=203+(offset-2)%2*155,(offset-2)//2*171
        x0,y0,x1,y1=shape(parse(path)).bounds
        cx,cy=(x0+x1)/2,(y0+y1)/2
        zoom=min(.52,141/max(x1-x0,y1-y0))
        color="#92372d" if j in ids else "#526878"
        fill="#162c42" if j in ids else "#305773"
        panes.append(f'<svg x="{x}" y="{y}" width="154" height="168">'
            f'<g transform="translate(77 94) scale({zoom} {-zoom}) translate({-cx} {-cy})">'
            f'<path d="{raw}" fill="#e7e3df"/><path d="{path}" fill="{fill}" fill-rule="evenodd"/>'
            f'<polyline points="{trace}" stroke="#ffdf9c" fill="none" stroke-width="{.95/zoom}"/>'
            f'<circle cx="{line[0][0]}" cy="{line[0][1]}" r="{1.7/zoom}" fill="#bf402a"/>'
            f'<circle cx="{line[-1][0]}" cy="{line[-1][1]}" r="{1.7/zoom}" fill="#1aa2d3"/></g><rect width="154" height="16" fill="#faf9f6"/><text x="5" y="13" font-size="12" font-weight="bold" fill="{color}">{escape(key)}{j}{name}</text></svg>')
    panes.append('</g>')
    return "".join(panes),171*count


def make():
    q=read(OUT/"queue.json")
    table=read(BOOK/"data/catalog.json")["characters"]
    items=list(q)
    plate=OUT/"plates"
    plate.mkdir(parents=True,exist_ok=True)
    index={}
    alternatives={}
    for start in range(0,len(q),20):
        end=min(start+20,len(q))
        rows=[]
        y=0
        name=f"part{start//20+1}"
        for pos in range(start,end,4):
            h=0
            for off,key in enumerate(items[pos:min(end,pos+4)]):
                row=q[key]
                g=load_source(key,row)
                labels=table[key]["sequence"]
                assert len(g["strokes"])==len(labels)==len(g["medians"])
                font=BOOK/f"data/font-inputs/{ord(key):x}.json"
                raw=escape(read(font)["path"])
                ids=row["uncovered"] or row["suspect_ids"] or list(range(1,len(labels)+1))
                ids=sorted(set(ids)|{i for ev in alternatives.get(key,[]) for i in ev["strokes"]})
                near=closest(ids,g["strokes"])[:max(0,2-len(ids))]
                view,height=cell(key,g,raw,labels,ids,near,off*518,y)
                rows.append(view)
                h=max(h,height)
                index[key]=dict(sheet=f"{name}.png",tile=pos-start+off+1,inspected=ids,
                    neighbors=near,font_sha256=digest(font.read_bytes()),source_glyph_sha256=row["source_glyph_sha256"])
            y+=h
        to_png(str(plate/name),rows,2072,y)
        write(plate/"index.json",index)


if __name__=="__main__":
    make()
