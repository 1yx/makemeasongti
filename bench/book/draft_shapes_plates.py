"""Render targeted stroke contacts from bound sources. Never assign verdicts."""
import math
from html import escape
from draft_shapes import BOOK, ROOT, OUT, read, write, digest, progress
from draft_ownership_geometry import generate
from draft_draw import PALETTE, to_png
from engine.outlines import parse,shape


def load_source(key,row):
    p=(ROOT/row["file"]).resolve()
    if not p.is_relative_to(ROOT) or "repairs" in p.parts:
        raise ValueError("source not in scope")
    raw=p.read_bytes()
    if digest(raw)!=row["source_glyph_sha256"]:
        raise ValueError("superseded source")
    g=read(p)
    assert key==g["char"]
    return g


def candidate_scan(queue,table):
    # All stroke pairs in the selected documents are considered independently
    # of QA labels, numerical ratings and the particular suspected numbers.
    proposals={}
    for key,row in queue.items():
        if row["browser_modified"]:
            continue
        g=load_source(key,row)
        names=[q[0] for q in table[key]["sequence"]]
        for no,(swap,alt) in enumerate(generate(g,names),1):
            f=OUT/"alternatives"/f"u{ord(key):x}-{no}.json"
            write(f,alt)
            proposals.setdefault(key,[]).append(dict(file=str(f.relative_to(OUT)),
                glyph_sha256=digest(f.read_bytes()),source_glyph_sha256=row["source_glyph_sha256"],
                strokes=[swap.giver+1,swap.taker+1],kind=swap.name))
    write(OUT/"proposals.json",proposals)
    return proposals


def closest(ids,paths):
    shapes=[shape(parse(p)) for p in paths]
    neighbors={}
    for j in ids:
        near=[]
        a=shapes[j-1]
        if a.is_empty:
            continue
        for i,b in enumerate(shapes,1):
            if i in ids or b.is_empty or b.distance(a)>2:
                continue
            length=a.boundary.intersection(b.buffer(1.8,quad_segs=2)).length
            if length>2:
                near.append((length,i))
        for length,i in sorted(near,reverse=True)[:3]:
            neighbors[i]=max(length,neighbors.get(i,0))
    return sorted(neighbors,key=neighbors.get,reverse=True)


def cell(key,g,raw,labels,ids,neighbors,tx,ty):
    slots=ids+neighbors
    count=math.ceil((len(slots)+2)/5)
    panes=[f'<g transform="translate({tx} {ty})"><rect width="516" height="{118*count-3}" fill="#faf9f6"/>']
    panes.append(f'<text x="6" y="13" fill="#16354a" font-size="13" font-weight="bold">{escape(key)} · {len(g["strokes"])}笔</text>')
    panes.append(f'<g transform="translate(2 103) scale(.09765625 -.09765625)"><path d="{raw}" fill="#143245" fill-rule="evenodd"/></g>')
    panes.append('<g transform="translate(104 103) scale(.09765625 -.09765625)">')
    for j,s in enumerate(g["strokes"]):
        color=PALETTE[j%len(PALETTE)]
        panes.append(f'<path d="{escape(s)}" fill="{color}" fill-opacity=".87" stroke="white" stroke-width="2.8" fill-rule="evenodd"/>')
    panes.append('</g>')
    for offset,j in enumerate(slots,2):
        name=escape(labels[j-1][0])
        path=escape(g["strokes"][j-1])
        line=g["medians"][j-1]
        trace=" ".join(f"{x},{y}" for x,y in line)
        x,y=offset%5*103,offset//5*118
        color="#92372d" if j in ids else "#526878"
        fill="#162c42" if j in ids else "#305773"
        panes.append(f'<g transform="translate({x} {y})"><text x="5" y="13" font-size="12" font-weight="bold" fill="{color}">{escape(key)}{j}{name}</text>'
            f'<g transform="translate(2 103) scale(.09765625 -.09765625)">'
            f'<path d="{raw}" fill="#e7e3df"/><path d="{path}" fill="{fill}" fill-rule="evenodd"/>'
            f'<polyline points="{trace}" stroke="#ffdf9c" fill="none" stroke-width="8"/>'
            f'<circle cx="{line[0][0]}" cy="{line[0][1]}" r="15" fill="#bf402a"/>'
            f'<circle cx="{line[-1][0]}" cy="{line[-1][1]}" r="15" fill="#1aa2d3"/></g></g>')
    panes.append('</g>')
    return "".join(panes),118*count


def make():
    q=read(OUT/"queue.json")
    table=read(BOOK/"data/catalog.json")["characters"]
    items=list(q)
    plate=OUT/"plates"
    plate.mkdir(parents=True,exist_ok=True)
    index={}
    alternatives=candidate_scan(q,table)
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
                near=closest(ids,g["strokes"])[:max(0,3-len(ids))]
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
