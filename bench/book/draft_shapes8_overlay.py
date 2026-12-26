"""Follow-up evidence for an upstream editing pass, with no edits or selection."""
from math import ceil
from draft_shapes8 import BOOK,OUT,ROOT,read,sha,ref,write,load_source,delta,file_key
from draft_shapes8_refresh import changed_pens
from draft_shapes8_direction import path_cell,relative
from draft_shapes6_panels import frame,axis,poly,label,D,R,B,LIGHT,to_png
from engine.outlines import shape,parse
from shapely.geometry import LineString


def compare(k,z,source,updated):
    if not updated.is_relative_to(BOOK)or "repairs" in updated.parts or updated.parent.name!="glyphs":
        raise ValueError("版本不在可读批次")
    g=load_source(k,z)
    patch=read(updated)
    ids=changed_pens(g,patch)
    review=sorted(set(ids["strokes"]+ids["medians"]))
    if not review:return
    ext,raw=ref(k,z,OUT)
    body=[label(2,18,k+"  左为原稿，中为新版，右侧按书写顺序叠加新版。红起绿止。",D,15)]
    results=[]
    for row,n in enumerate(review):
        i=n-1
        cells=[label(4,16,str(n)+" "+z["sequence"][i],R,14)]
        y=25+row*257
        for offset,a in enumerate((g,patch)):
            p,m=a["strokes"][i],a["medians"][i]
            x=offset*365
            cells.append(frame(x,65,100,100,poly(raw,LIGHT)+poly(p,R)))
            cells.append(path_cell(x+101,3,259,250,p,m,poly(raw,LIGHT)))
            s=shape(parse(p))
            center=LineString(m)
            results.append(dict(n=n,revised=bool(offset),direction=relative(m),
               outside=round(center.difference(s).length,5),simple=center.is_simple))
        for j in range(3):
            upto=min(len(g["strokes"]),i+j)
            accumulated="".join(poly(t,D)for t in patch["strokes"][:upto])
            cells.append(frame(734+j*104,65,100,100,accumulated))
            cells.append(label(741+j*104,195,"写至 "+str(upto)))
        body.append(f'<g transform="translate(0 {y})">'+"".join(cells)+"</g>")
    filename="plates/revision-"+file_key(k)
    to_png(str(OUT/filename),body,1050,25+257*len(review))
    item=dict(prior=sha(source),updated=sha(updated),changed=ids,directions=results,
              display_delta=delta(raw,patch["strokes"]),sheet=filename+".png",sheet_sha256=sha(OUT/(filename+".png")))
    write(OUT/(filename+".json"),item)
    print(k,ids,item["display_delta"])


def run():
    q=read(OUT/"queue.json")
    for k,round_name in read(OUT/"upstream.json").items():
        if not round_name.startswith("review")or not round_name[6:].isdecimal():raise ValueError(round_name)
        compare(k,q[k],ROOT/q[k]["file"],(BOOK/round_name/f"glyphs/{file_key(k)}.json").resolve())


if __name__=="__main__":
    run()
