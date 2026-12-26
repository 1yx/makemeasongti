"""Apply stroke centerline corrections only to the bound, finalized draft versions."""
from draft_edit import bind, digest, edits, BOOK, DATA, OUT, read, save, source, qa_run
from draft_publish import copy_file,publish
from shapely.geometry import LineString
from engine.outlines import shape,parse
import argparse
import numpy as np


def apply(chars=None, run=False):
    bind()
    cut_edits=edits()
    sweep_edits=read(OUT/'medians.json')
    dst=OUT/'sweeps'
    ready=''
    for k in chars or sweep_edits:
        row=sweep_edits[k]
        src=OUT/("fixed" if k in cut_edits else "pass0")
        glyph=src/f"glyphs/{k}.json"
        if row["base_sha256"]!=digest(glyph):
            raise ValueError("成稿版本已变，需重新检查 "+k)
        g=read(glyph)
        d=read(src/f"detail/{k}.json")
        d["manual_medians"]=row
        for label,points in row["changes"].items():
            i=int(label)-1
            poly=shape(parse(g["strokes"][i]))
            if points=="reverse":
                points=g["medians"][i][::-1]
            line=LineString(points)
            if not line.is_simple or not np.isfinite(points).all() or line.length<10:
                raise ValueError((k,i+1,points))
            e=line.difference(poly)
            gap=max(max(a-b,c-d) for a,b,c,d in [(line.bounds[0],poly.bounds[0],poly.bounds[2],line.bounds[2]),
                                                 (line.bounds[1],poly.bounds[1],poly.bounds[3],line.bounds[3])])
            if e.length>.2:
                print(k,i+1,d["names"][i],"外",round(e.length,2),str(e.simplify(.5))[:190])
            if gap>100:
                print(k,i+1,d["names"][i],"距",round(gap))
            g['medians'][i]=points
        save(dst/f"glyphs/{k}.json",g)
        save(dst/f"detail/{k}.json",d)
        copy_file(src/f"detail/{k}-check.json",dst/f"detail/{k}-check.json")
        ready+=k
    print("中线修订",len(ready),sum(len(sweep_edits[k]["changes"]) for k in ready),flush=True)
    if run:
        qa_run(dst,ready,already_finalized=True)
        publish(ready,folder_override=dst)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("chars",nargs="?")
    p.add_argument("--run",action="store_true")
    args=p.parse_args()
    apply(args.chars,args.run)
