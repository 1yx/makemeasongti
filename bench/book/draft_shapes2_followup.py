"""Visual inspection of additional contacts using the original, unedited source."""
from itertools import combinations
from math import ceil
from html import escape
from draft_shapes2 import BOOK, OUT, read, write
from draft_shapes_plates import load_source
from draft_draw import to_png
from engine.outlines import parse, shape


def collect():
    notes=read(OUT / "focus.json")
    refs=read(OUT / "queue.json")
    candidates=read(OUT / "alternatives.json")
    pairs=[]
    for k,ids in notes.items():
        source=load_source(k,refs[k])
        indices=sorted({i-1 for i in ids})
        affected={i-1 for i in refs[k]["affected"]}
        proposed={i-1 for row in candidates.get(k,[]) for i in row["strokes"]}
        if k in candidates and affected<=proposed:
            continue
        shapes=[shape(parse(s)) for s in source["strokes"]]
        options=[]
        for i,j in combinations(indices,2):
            if not ({i,j} & affected):
                continue
            a,b=shapes[i],shapes[j]
            if a.distance(b)>.8:
                continue
            shared=a.boundary.intersection(b.buffer(.52,quad_segs=2))
            if shared.length<.5:
                continue
            x0,y0,x1,y1=shared.bounds
            cx,cy=shared.centroid.coords[0]
            score=shared.length
            if i in affected and j in affected:
                score*=1.85
            options.append((score,(k,i,j,cx,cy,max(x1-x0,y1-y0))))
        for _,item in sorted(options,reverse=True)[:2]:
            pairs.append(item)
    evidence={}
    for start in range(0,len(pairs),24):
        page=f"other{start//24+1}"
        body=[]
        for cell,(k,i,j,cx,cy,span) in enumerate(pairs[start:start+24]):
            source=load_source(k,refs[k])
            raw=escape(read(BOOK/f"data/font-inputs/{ord(k):x}.json")["path"])
            resize=min(1.18,118/max(1,span))
            for off,num in enumerate((None,i,j)):
                label=k if num is None else f"{k} {num+1}"
                path=raw if num is None else escape(source["strokes"][num])
                fill=("#193347","#a23849","#198385")[off]
                x=(cell%4)*432+off*143
                y=cell//4*164
                body.append(f'<svg x="{x}" y="{y}" width="142" height="160">'
                    f'<rect width="142" height="160" fill="#faf9f6"/>'
                    f'<g transform="translate(71 85) scale({resize} {-resize}) translate({-cx} {-cy})">'
                    f'<path d="{raw}" fill="#e5e1dc"/><path d="{path}" fill="{fill}"/></g>'
                    f'<rect width="142" height="16" fill="#faf9f6"/>'
                    f'<text x="5" y="13" font-size="12" font-weight="bold" fill="{fill}">{label}</text></svg>')
            evidence.setdefault(k,[]).append(dict(sheet=page+".png",slot=cell+1,indices=[i+1,j+1]))
        to_png(str(OUT/"plates"/page),body,1728,164*ceil(len(body)/12))
    write(OUT/"plates/others.json",evidence)


if __name__=="__main__":
    collect()
