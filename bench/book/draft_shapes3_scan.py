"""Snapshot the alternatives as independent versions for review.

Enumerate candidate strokes without supplying the alert pairs. Pairs are used
only as a viewing index after all geometry edits are complete.
"""
from collections import Counter
from math import ceil
from draft_shapes3 import BOOK,OUT,read,write,digest,progress
from draft_shapes_plates import load_source
from draft_shapes3_geometry import generate,scope
from draft_shapes2_compare import part
from draft_draw import to_png


def run(*,secondary=False):
    origin="extra" if secondary else "alternatives"
    sheet="more" if secondary else "try"
    q=read(OUT/"queue.json")
    extra=read(OUT/"focus.json")
    choices={}
    all_counts=Counter()
    for n,(k,row) in enumerate(q.items()):
        if n%6==0:
            progress(list(q)[n:n+8],done=len(q),total=len(q),changed=read(BOOK/"agents/drafts.json")["changed"],stage="比较接缝备选")
        if not extra.get(k) or row["browser_modified"]:
            continue
        g=load_source(k,row)
        for ev,novo in generate(g,secondary=secondary):
            all_counts[ev.mode]+=1
            pair=[ev.owner+1,ev.neighbor+1]
            if not any(set(pair)<=set(f) for f in extra[k]):
                continue
            num=len(choices.setdefault(k,[]))+1
            p=OUT/f"{origin}/u{ord(k):x}.{num}.json"
            write(p,novo)
            choices[k].append(dict(file=str(p.relative_to(OUT)),
                source_glyph_sha256=row["source_glyph_sha256"],glyph_sha256=digest(p.read_bytes()),
                pair=pair,owner=pair[0],neighbor=pair[1],kind=ev.name,mode=ev.mode,
                area=ev.chip.area,center=list(ev.chip.centroid.coords[0]),extent=max(145,scope(ev.chip)*1.72)))
    write(OUT/f"{origin}.json",choices)
    write(OUT/("extra-scan.json" if secondary else "scan.json"),dict(all_counts=all_counts,sites=sum(map(len,choices.values()))))
    slots=[(k,n,rec)for k,rows in choices.items()for n,rec in enumerate(rows,1)]
    index={}
    for off in range(0,len(slots),14):
        cells=[]
        name=sheet+str(off//14+1)
        for j,(k,n,rec) in enumerate(slots[off:off+14]):
            glyph=load_source(k,q[k])
            p=(OUT/rec["file"]).resolve()
            if not p.is_relative_to(OUT) or "repairs" in p.parts:
                raise ValueError("outside candidate directory")
            assert digest(p.read_bytes())==rec["glyph_sha256"]
            raw=read(BOOK/f"data/font-inputs/{ord(k):x}.json")["path"]
            a,b=[i-1 for i in rec["pair"]]
            cell=part(raw,glyph,read(p),a,b,rec["center"],rec["extent"],(j%2)*858,(j//2)*164,
                         f"{k}{n}  {a+1}/{b+1}")
            cells.append(cell)
            index.setdefault(k,[]).append(dict(option=n,pair=rec["pair"],sheet=name+".png",slot=j+1))
        to_png(str(OUT/"plates"/name),cells,1716,164*ceil(len(cells)/2))
    write(OUT/("plates/more.json" if secondary else "plates/options.json"),index)
    progress(choices,done=len(q),total=len(q),changed=read(BOOK/"agents/drafts.json")["changed"],stage="复查端部候选")


if __name__=="__main__":
    import sys
    run(secondary="--extra" in sys.argv)
