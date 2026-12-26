"""Re-evaluate local stem crossings on a manifest, keeping base glyphs intact.

Do not use previous review results or filter by character. The original guides
and outlines are retained for unrelated strokes. The output is a draft folder
with the same format as produce.py, suitable for finish.py.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from engine.outlines import parse, shape
from engine.intersecting_stems import restore
from engine.corner_assignments import proposals


def read(p):
    return json.loads(p.read_bytes())


def draft(folder,k,data):
    target=folder/(k+".json")
    raw=json.dumps(data,ensure_ascii=False,separators=(",",":"),allow_nan=False).encode()
    temp=target.with_suffix(".tmp")
    temp.write_bytes(raw)
    temp.replace(target)
    return sha256(raw).hexdigest()


def linestring(p):
    ring=list(p.exterior.coords)[:-1]
    return "M "+" L ".join(f"{x:.10g} {y:.10g}" for x,y in ring)+" Z"


def propose(g):
    old=[shape(parse(s)) for s in g["strokes"]]
    new,events=restore(old)
    new,corners=proposals(new)
    events.extend(corners)
    if not events:
        return
    paths=[linestring(b) if a is not b else d for d,a,b in zip(g["strokes"],old,new,strict=True)]
    return dict(g,strokes=paths),events


def run(src,out):
    for sub in ("detail","glyphs","done"):
        (out/sub).mkdir(exist_ok=True,parents=True)
    from bench.book.postflight import get_source
    from bench.book.current import Inventory
    from bench.book.independent import save
    current=Inventory(Path.cwd())
    files=read(src)
    labels="".join(files)
    state=Path("progress")/"crossings.json"
    changes={}
    def progress(n):
        save(state,dict(name="笔画交点与接缝复查",total=len(files),done=n,keys=labels[n:n+8],batch=True))
    progress(0)
    for i,(k,path) in enumerate(files.items(),1):
        if i%96==0:
            progress(i)
        if i%250==0:
            print(i,k,flush=True)
        file=Path(path)
        raw=file.read_bytes()
        glyph=json.loads(raw)
        if glyph.get("char")!=k:
            raise ValueError("目标码位不符 "+k)
        result=propose(glyph)
        if result is None:
            continue
        g,events=result
        detail=read(get_source(k,file,current))
        if len(detail["guides"])!=len(g["strokes"]):
            raise ValueError("切分中线数量不符 "+k)
        detail["source_sha256"]=sha256(raw).hexdigest()
        detail["local_stem_edits"]=events
        before=detail.get("changes",[])
        # Mirror refine() when a real overlapping crossing has replaced
        # an exposed seam. Preserve the original log for auditability.
        overlaps=[row["strokes"] for row in events if row["rule"]=="穿撇的竖笔缺少上端"]
        old_seams=[x for x in before if x.get("kind")=="shoulder" and x.get("strokes") in overlaps]
        detail["pre_repair_seams"]=old_seams
        detail["changes"]=[x for x in before if x not in old_seams]
        detail["changes"].extend(dict(kind="ownership",**change)for change in events)
        if "review_outlines" in detail:
            detail["review_outlines"]=g["strokes"]
        signature=draft(out/"detail",k,detail)
        draft(out/"glyphs",k,g)
        draft(out/"done",k,dict(char=k,proposal=True,detail=signature))
        changes[k]=dict(source=path,source_sha256=detail["source_sha256"],events=events)
        print(k,events,flush=True)
    progress(len(files))
    (out/"proposals.json").write_text(json.dumps(changes,ensure_ascii=False,indent=1))
    (out/"keys.txt").write_text("".join(changes))
    print("待独立验证",len(changes),"".join(changes))


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("src",type=Path)
    cli.add_argument("out",type=Path)
    opts=cli.parse_args()
    run(opts.src,opts.out)
