"""Review the actual edge at 100 px and magnify the touching ink separately."""
from math import ceil
from shapely.geometry import LineString, Point
from draft_shapes4 import BOOK,OUT,read,write,digest
from draft_shapes_plates import load_source
from draft_shapes3_plates import poly,axis,shape,parse,D,B,R,LIGHT,to_png


def frame(x,y,w,h,body,cx=512.,cy=384.,scale=.09765625):
    return (f'<svg x="{x}" y="{y}" width="{w}" height="{h}">'
            f'<rect width="{w}" height="{h}" fill="#fcfaf7"/>'
            f'<g transform="translate({w/2} {h/2}) scale({scale} {-scale}) translate({-cx} {-cy})">'
            +body+'</g></svg>')


def target(p,axis,forms,pairs):
    contacts=[]
    for i,q in forms:
        overlap=p.boundary.intersection(q.buffer(.3,quad_segs=2))
        if overlap.is_empty:
            continue
        edge=overlap.length
        contacts.append((edge,i,overlap))
    if not contacts:
        options=sorted((p.distance(q),i,q) for i,q in forms)
        _,j,q=options[0]
        c=p.boundary.interpolate(p.boundary.project(q.centroid))
        return j,c.x,c.y,242.
    edge,j,selected=max(contacts,key=lambda z:z[0])
    x0,y0,x1,y1=selected.bounds
    return j,(x0+x1)/2,(y0+y1)/2,max(166,1.4*(x1-x0),1.4*(y1-y0))


def panel(k,g,raw,labels,pair,affected,tile):
    i=affected-1
    choices=[j-1 for j in pair if j!=affected]
    if not choices:
        choices=[j for j in range(len(labels)) if i!=j]
    a=shape(parse(g["strokes"][i]))
    forms=[(j,shape(parse(g["strokes"][j])))for j in choices]
    j,cx,cy,d=target(a,g["medians"][i],forms,pair)
    b=shape(parse(g["strokes"][j]))
    x=(tile%2)*890
    y=(tile//2)*184
    scale=150/d
    header=f"{k}  {i+1}{labels[i][0]}    /    {j+1}{labels[j][0]}"
    body=[f'<g transform="translate({x} {y})"><rect width="888" height="182" fill="#eeebe7"/>'
          f'<text x="6" y="14" font-size="13" font-weight="bold" fill="#82332d">{header}</text>']
    a_path=g["strokes"][i]
    b_path=g["strokes"][j]
    body.append(frame(3,34,100,100,poly(raw,D)))
    body.append(frame(106,34,100,100,poly(raw,LIGHT)+poly(a_path,D)+axis(g["medians"][i],"#e9aa49")))
    ax,ay,bx,by=a.bounds
    body.append(frame(210,18,133,161,poly(raw,LIGHT)+poly(a_path,D)+axis(g["medians"][i],"#fbb54d",3.4),
        (ax+bx)/2,(ay+by)/2,min(122/max(1,bx-ax),144/max(1,by-ay))))
    pairs=[poly(raw,D),
           poly(raw,LIGHT)+poly(a_path,R)+f'<g opacity=".78">{poly(b_path,B)}</g>',
           poly(raw,LIGHT)+poly(a_path,D)+axis(g["medians"][i],"#ee9944",1.15/scale),
           poly(raw,LIGHT)+poly(b_path,D)+axis(g["medians"][j],"#ee9944",1.15/scale)]
    for z,s in enumerate(pairs):
        body.append(frame(345+z*136,18,134,161,s,cx,cy,scale))
    for tx,label in ((4,"原字"),(106,"分笔"),(213,"本笔"),(350,"原墨"),(485,"交会"),(619,str(i+1)),(753,str(j+1))):
        body.append(f'<text x="{tx}" y="{153 if tx<210 else 13}" font-size="11" fill="#33485b">{label}</text>')
    body.append("</g>")
    return "".join(body),[i+1,j+1]


def run(queue=None,prefix="edge",indexfile="index.json",focus=None,folder=OUT):
    q=read(folder/"queue.json") if queue is None else queue
    table=read(BOOK/"data/catalog.json")["characters"]
    rows=[]
    for k,v in q.items():
        for i in v["affected"]:
            pair=sorted({s for p in v["pairs"] if i in p for s in p}) or [i]
            rows.append((k,pair,i))
        if focus is not None:
            for p in focus.get(k,[]):
                if (k,sorted(p),p[0]) not in rows:
                    rows.append((k,sorted(p),p[0]))
    index={}
    (folder/"plates").mkdir(exist_ok=True)
    for off in range(0,len(rows),12):
        cells=[]
        name=f"{prefix}{off//12+1}"
        for j,(k,pair,i) in enumerate(rows[off:off+12]):
            source=q[k]
            g=load_source(k,source)
            f=BOOK/f"data/font-inputs/{ord(k):x}.json"
            raw=read(f)["path"]
            slot,ids=panel(k,g,raw,table[k]["sequence"],pair,i,j)
            cells.append(slot)
            record=index.setdefault(k,dict(source_glyph_sha256=source["source_glyph_sha256"],
                font_sha256=digest(f.read_bytes()),panels=[]))
            record["panels"].append(dict(sheet=name+".png",slot=j+1,pair=ids,target=i))
        to_png(str(folder/"plates"/name),cells,1780,184*ceil(len(cells)/2))
    write(folder/"plates"/indexfile,index)


if __name__=="__main__":
    run()
