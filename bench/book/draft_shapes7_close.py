"""Inspect joins at native and enlarged size. No prior audit geometry is used."""
from draft_shapes7 import BOOK,OUT,read,write,digest
from draft_shapes_plates import load_source
from draft_shapes4_plates import frame
from draft_shapes3_plates import poly,axis,shape,parse,D,B,R,LIGHT,to_png
from shapely.geometry import Point,LineString
from shapely.ops import unary_union
from draft_ownership_geometry import PX


def label(x,y,s,colour=D,size=12):
    return f'<text x="{x}" y="{y}" font-size="{size}" fill="{colour}">{s}</text>'


def row(k,ids,g,raw):
    a,b=ids[0]-1,ids[1]-1
    p,q=[shape(parse(g["strokes"][i]))for i in (a,b)]
    contact=p.intersection(q.buffer(.025))
    if contact.is_empty:raise ValueError("disconnected")
    l,t,r,u=contact.bounds
    x,y=(l+r)/2,(u+t)/2
    width=max(118,r-l+90,u-t+90)
    scale=220/width
    items=[label(0,15,f"{k}  {a+1} / {b+1}",R,15)]
    A,C=g["strokes"][a],g["strokes"][b]
    M,N=g["medians"][a],g["medians"][b]
    items.append(frame(0,18,100,100,poly(raw,D)))
    items.append(frame(0,122,100,100,poly(A,D)))
    for i,body in enumerate((poly(raw,D),poly(A,D),poly(C,D),poly(A,R)+f'<g opacity=".78">{poly(C,B)}</g>',
        poly(A,D)+axis(M,"#ecac4c",1.8/scale),poly(C,D)+axis(N,"#ecac4c",1.8/scale))):
        bg=poly(raw,LIGHT)if i>=3 else ""
        items.append(frame(102+223*i,2,221,222,bg+body,x,y,scale))
    return "".join(items)


def main():
    q=read(OUT/"queue.json")
    pairs=read(OUT/"focus.json")
    for start in range(0,len(pairs),5):
        cells=[]
        for n,k in enumerate(list(pairs)[start:start+5]):
            g=load_source(k,q[k])
            raw=read(BOOK/f"data/font-inputs/{ord(k):x}.json")["path"]
            cells.append(f'<g transform="translate(0 {n*226})">'+row(k,pairs[k],g,raw)+'</g>')
        to_png(str(OUT/f"plates/close{start//5+1}"),cells,1440,len(cells)*226)


if __name__=="__main__":
    main()
