"""Compare old and candidate display paths, grouped per junction."""
import argparse
from pathlib import Path
from bench.book.review_full_check import TARGET,load,read,write,sha,heads,branches
from bench.book import review_turn_boards as boards


def relocate(detail):
    points=detail.get("contacts",[])
    if points:
        use=points if len(points)<6 else points[:4]
        return [sum(p[i]for p in use)/len(use)for i in (0,1)]
    if "units"in detail:
        return detail["units"]["locations"][0]
    return detail["trace_tail"][0][-1]


def illustrate():
    seen=TARGET/"local-illustrated.json"
    prev=read(seen)if seen.exists()else {}
    items=read(TARGET/"opportunities.json")
    boards.PLATES=TARGET/"plates"
    preview=TARGET/"preview"
    preview.mkdir(exist_ok=True)
    for tag,operation in (("branches",branches),("heads",heads)):
        rows=[]
        original={}
        proposed={}
        idx=sum(v["group"]==tag for v in prev.values())
        for k,v in items.items():
            if tag not in v["groups"]or k+tag in prev:
                continue
            g,ink=load(k,v)
            draft,events=operation(g,ink)
            p=preview/(tag+"-"+k+".json")
            write(p,draft)
            original[k]=v
            proposed[k]=dict(path=str(p),glyph_sha256=sha(p.read_bytes()))
            for t in v["groups"][tag]["items"]:
                for j in t["strokes"]:
                    rows.append((k,dict(stroke=j,kind=t["kind"][:9],position=relocate(t),
                                extent_px=float(t.get("area_px2",0))**.5)))
            prev[k+tag]=dict(group=tag,source=v["glyph_sha256"],proposal=proposed[k]["glyph_sha256"],
                              source_plate=tag+"-"+str(idx)+"-src",proposal_plate=tag+"-"+str(idx)+"-new")
        if rows:
            boards.render(tag+"-"+str(idx)+"-src",rows,original)
            boards.render(tag+"-"+str(idx)+"-new",rows,proposed)
    write(seen,prev)
    print(len(prev))


if __name__=="__main__":
    illustrate()
