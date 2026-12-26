"""Create local unscored alternatives. Use routing details only for panel layout."""
from math import ceil
from draft_shapes4 import BOOK,OUT,read,write,digest
from draft_shapes4_geometry import generate
from draft_shapes_plates import load_source
from draft_shapes3_plates import poly,axis,shape,parse,D,B,R,LIGHT,to_png
from draft_shapes4_plates import frame
from draft_shapes2_compare import part


def core(p,q,i,j):
    old,new=p["strokes"][i],q["strokes"][i]
    return (frame(2,19,100,100,poly(old,D))+frame(106,19,100,100,poly(new,R))
        +frame(212,19,100,100,poly(q["strokes"][j],D)))


def scan(folder='alternatives',gen=generate,queue=None,root=OUT):
    q=read(root/"queue.json") if queue is None else queue
    table=read(BOOK/"data/catalog.json")["characters"]
    output={}
    limit=read(root/"focus.json") if folder in ("restore","tips") else None
    for k,row in q.items():
        if limit is not None and k not in limit:continue
        if row.get("browser_modified"):
            continue
        glyph=load_source(k,row)
        labels=[v[0] for v in table[k]["sequence"]]
        options=[]
        for sites,alt in gen(glyph,labels):
            involved=sorted({z[r] for z in sites for r in ("owner","neighbor")})
            if not set(row["affected"])&set(involved):
                continue
            n=len(options)+1
            p=root/f"{folder}/u{ord(k):x}.{n}.json"
            write(p,alt)
            options.append(dict(file=str(p.relative_to(root)),strokes=involved,sites=sites,
                source_glyph_sha256=row["source_glyph_sha256"],glyph_sha256=digest(p.read_bytes())))
        if options:
            output[k]=options
    write(root/f"{folder}.json",output)


def sheet(folder="alternatives",index="options",prefix="opt",queue=None,root=OUT):
    q=read(root/"queue.json") if queue is None else queue
    output=read(root/f"{folder}.json")
    slots=[]
    for k,options in output.items():
        for n,r in enumerate(options,1):
            for z in r["sites"]:slots.append((k,n,r,z))
    panels={}
    for off in range(0,len(slots),12):
        cells=[]
        name=f"{prefix}{off//12+1}"
        for t,(k,n,rec,z) in enumerate(slots[off:off+12]):
            source=load_source(k,q[k])
            p=(root/rec["file"]).resolve()
            if not p.is_relative_to(root) or "repairs" in p.parts:
                raise ValueError("outside local alternatives")
            assert digest(p.read_bytes())==rec["glyph_sha256"]
            alt=read(p)
            raw=read(BOOK/f"data/font-inputs/{ord(k):x}.json")["path"]
            i,j=z["owner"]-1,z["neighbor"]-1
            item=part(raw,source,alt,i,j,z["center"],z["extent"],0,0,f"{k}{n}  {i+1}/{j+1}")
            # The first two small panels show actual 100 pixel stroke size.
            item+=f'<g transform="translate(852 0)">{core(source,alt,i,j)}</g>'
            item+=f'<text x="857" y="140" font-size="12" fill="#313f50">{k} {n} / {z["kind"]}</text>'
            cells.append(f'<g transform="translate({(t%2)*1170} {(t//2)*164})">{item}</g>')
            panels.setdefault(k,[]).append(dict(sheet=name+".png",slot=t+1,option=n,pair=[i+1,j+1]))
        to_png(str(root/"plates"/name),cells,2340,164*ceil(len(cells)/2))
    write(root/f"plates/{index}.json",panels)


if __name__=="__main__":
    import sys
    if len(sys.argv)==1:
        scan()
        sheet()
    elif sys.argv[1]=="extra":
        from draft_shapes4_extra import generate as more
        scan("extra",more)
        sheet("extra","more","more")
    elif sys.argv[1]=="exchange":
        from draft_shapes4_exchange import generate as meet
        scan("exchange",meet)
        sheet("exchange","seams","seam")
    elif sys.argv[1]=="restore":
        from draft_shapes4_restore import generate as stitch
        scan("restore",stitch)
        sheet("restore","patches","patch")
    elif sys.argv[1]=="tips":
        from draft_shapes4_tips import generate as cap
        scan("tips",cap)
        sheet("tips","caps","cap")
    else:
        raise ValueError("unknown batch")
