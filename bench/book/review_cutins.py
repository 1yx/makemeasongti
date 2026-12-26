"""Inspect a localized group of junctions, only on the selected source paths."""
from pathlib import Path
import argparse

from bench.book.current import downstream
from bench.book.review_pending import generate,prepare,submit,read,save,sha,ROOT
from bench.book.review_shared import near_contacts

TARGET=ROOT/"review17"
NOTES=Path(__file__).with_name("review_cutins_notes.json")
EDIT=Path(__file__).with_name("review_cutins_edits.json")


def status(queue,keys,done=0,changed=0,mode="working"):
    save(ROOT/"agents/review.json",dict(stage="逐笔复核",task="原字内部的笔缘转折",
         upstream="当前可用的文津原墨和轨迹",total=len(queue),released=len(queue),
         done=done,changed=changed,status=mode,prior_extra=1477,phase="verify",keys=keys[:8]))


def routes():
    listed=read(ROOT/"remaining-independent-05.json")
    return {k:[p["strokes"] for p in r["proof"] if p["kind"]=="原字内部笔缘转折"]
            for k,r in listed.items() if "原字内部笔缘转折"in r["reasons"] and
            "repairs" not in Path(r["glyph"]).parts}


def sources():
    manifest=read(ROOT/"manifest.json")
    paths={k:Path(manifest[k]) for k in routes() if "repairs"not in Path(manifest[k]).parts}
    assert not downstream(ROOT.resolve(),paths)
    assert all("repairs" not in p.parts for p in paths.values())
    return paths


def initialize():
    TARGET.mkdir(exist_ok=True,parents=True)
    paths=sources()
    queue={}
    for k,rows in routes().items():
        if k not in paths:
            continue
        path=paths[k]
        g=read(path)
        candidates=[pair for row in rows for pair in ([row] if len(row)==2 else near_contacts(g,row[0]))]
        pairs=list({tuple(sorted(p)):p for p in candidates}.values())
        queue[k]=dict(source=str(path),source_sha256=sha(path.read_bytes()),pairs=pairs,
                      focus=sorted({n for row in rows for n in row}),localized=rows)
    save(TARGET/"hints.json",{k:r["focus"]for k,r in queue.items()})
    save(TARGET/"queue.json",queue)
    status(queue,"".join(queue))
    print(len(queue),sum(len(t["localized"])for t in queue.values()),"".join(queue),flush=True)
    return queue


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--initialize",action="store_true")
    parser.add_argument("--generate",action="store_true")
    parser.add_argument("--report",action="store_true")
    args=parser.parse_args()
    table=read(ROOT/"data/catalog.json")["characters"]
    q=initialize() if args.initialize else read(TARGET/"queue.json")
    if args.initialize:
        prepare(q,table,True,TARGET=TARGET,EDIT=EDIT)
    if args.generate or args.report:
        from bench.book.review_inneredge import rebuild
        if args.generate:
            generate(q,implementation=rebuild,EDIT=EDIT)
            prepare(q,table,False,TARGET=TARGET,EDIT=EDIT)
        if args.report:
            submit(q,table,implementation=rebuild,TARGET=TARGET,EDIT=EDIT,NOTES=NOTES,tracker=status,sources=sources)
