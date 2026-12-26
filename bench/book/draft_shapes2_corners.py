"""Compare neighboring strokes at the same native scale."""
from draft_shapes2 import BOOK, OUT, read, write
from draft_shapes_plates import load_source
from draft_draw import to_png
from engine.outlines import parse,shape
from shapely.ops import unary_union
from html import escape
from math import ceil


def main():
    todo=read(OUT/"corners.json")
    refs=read(OUT/"queue.json")
    labels=read(BOOK/"data/catalog.json")["characters"]
    index={}
    for off in range(0,len(todo),10):
        name=f"corner{off//10+1}"
        body=[]
        for cell,k in enumerate(list(todo)[off:off+10]):
            ids=todo[k]
            g=load_source(k,refs[k])
            paths=[shape(parse(g["strokes"][i-1])) for i in ids]
            raw=escape(read(BOOK/f"data/font-inputs/{ord(k):x}.json")["path"])
            contacts=[p.boundary.intersection(q.buffer(.4)) for i,p in enumerate(paths) for j,q in enumerate(paths) if i!=j and p.distance(q)<.1]
            zone=unary_union(contacts or paths)
            x0,y0,x1,y1=zone.bounds
            z=min(1.42,152/max(x1-x0,y1-y0,10))
            cx,cy=(x0+x1)/2,(y0+y1)/2
            for slot,i in enumerate([0]+ids):
                x=(cell%2)*910+slot*180
                y=(cell//2)*203
                label=k+(" 原" if not i else f" {i}"+labels[k]["sequence"][i-1][0])
                p=raw if not i else escape(g["strokes"][i-1])
                points=" ".join(f"{x},{y}" for x,y in g["medians"][i-1]) if i else ""
                body.append(f'<svg x="{x}" y="{y}" width="179" height="200"><rect width="179" height="200" fill="#faf9f6"/>'
                    f'<g transform="translate(89 110) scale({z} {-z}) translate({-cx} {-cy})"><path d="{raw}" fill="#e6e3df"/>'
                    f'<path d="{p}" fill="#172f45" fill-rule="evenodd"/><polyline points="{points}" fill="none" stroke-width="{1.1/z}" stroke="#ef9c4a"/></g>'
                    f'<rect width="179" height="16" fill="#faf9f6"/><text x="6" y="13" font-size="12" fill="#943623" font-weight="bold">{label}</text></svg>')
            index[k]=dict(sheet=name+".png",cell=cell+1,indices=ids)
        to_png(str(OUT/"plates"/name),body,1820,1015)
    write(OUT/"plates/corners.json",index)


if __name__=="__main__":
    main()
