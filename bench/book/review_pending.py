"""Recheck remaining local turns on the same source population."""
from pathlib import Path
import argparse
from shutil import copyfile
from bench.book.review_residual import prepare_all,panels,report,browser_repeat,ready
from bench.book.review_contrast import save
from bench.book.review_overlap import latest,panels as pair_panels
from bench.book.review_evidence import ROOT,read,sha
from bench.book.review_shared import details,contact_evidence,near_contacts
from bench.book.review_neck import curved_entries,vertices,revise

TARGET=ROOT/"review15"
NOTES=Path(__file__).with_name("review_pending_notes.json")
EDIT=Path(__file__).with_name("review_pending_edits.json")


def status(q,keys,done=0,changed=0,mode="working"):
    save(ROOT/"agents/review.json",dict(stage="逐笔复核",task="笔尖与邻笔交口复查",
        upstream="重复用墨修订稿与文津轮廓",total=len(q),released=len(q),
        done=done,changed=changed,status=mode,prior_extra=1424,phase="verify",keys=keys[:8]))


def initialize():
    TARGET.mkdir(exist_ok=True,parents=True)
    paths=latest()
    previous=read(ROOT/"review14/queue.json")
    batch=read(ROOT/"remaining-independent-04.json")
    queue={}
    for k,old in previous.items():
        p=paths[k]
        raw=read(ROOT/f"data/font-inputs/{ord(k):x}.json")["path"]
        g=revise(read(p),raw,[])[0]
        original=vertices(raw)
        # Only stroke numbers are used for choosing the illustrations.
        groups=[x["strokes"] for x in batch.get(k,{}).get("proof",[])
                if x["kind"]=="原字内部笔缘转折"]
        for i,(u,line) in enumerate(zip(g["strokes"],g["medians"],strict=True),1):
            if any(curved_entries(u,line,original)):
                groups.append([i])
        if not groups:
            continue
        focus=sorted({i for row in groups for i in row})
        pairs=[(i,j) for i,j in old["pairs"] if i in focus or j in focus]
        for row in groups:
            if len(row)==1:
                pairs.extend(tuple(pair) for pair in near_contacts(g,row[0]))
            elif len(row)==2:
                pairs.append(tuple(row))
                for i in row:
                    pairs.extend(tuple(pair) for pair in near_contacts(g,i))
        pairs=list({tuple(sorted(a)):a for a in pairs}.values())
        queue[k]=dict(source=str(p),source_sha256=sha(p.read_bytes()),focus=focus,pairs=pairs)
    save(TARGET/"hints.json",{k:r["focus"]for k,r in queue.items()})
    save(TARGET/"queue.json",queue)
    status(queue,"".join(queue))
    print(len(queue),"".join(queue),flush=True)
    return queue


def prepare(q,table,initial,*,TARGET=TARGET,EDIT=EDIT):
    rows=dict(ready(q))
    if initial:
        directory=TARGET/"source"
        directory.mkdir(exist_ok=True)
    option="--"+TARGET.name
    prepare_all(q,table,initial=initial,TARGET=TARGET,EDIT=EDIT,option=option)
    panels(q,not initial,TARGET=TARGET)
    if initial:
        pair_panels(rows,table,True,TARGET=TARGET)
        for path in [TARGET/"canvas.json",*TARGET.glob("strip-*.png")]:
            copyfile(path,directory/path.name)
    else:
        browser_repeat(TARGET=TARGET,option=option)
        details(q,table,TARGET=TARGET,EDIT=EDIT)


def generate(q,*,implementation=None,EDIT=EDIT):
    if implementation is None:
        from bench.book.review_neck import rebuild as implementation
    signed={}
    for k,(p,_) in ready(q):
        g=read(p)
        raw=read(ROOT/f"data/font-inputs/{ord(k):x}.json")["path"]
        proposal,edits=implementation(g,raw)
        if not edits:
            continue
        diff={n:dict(path=b,median=v) for n,(a,b,u,v) in enumerate(zip(g["strokes"],
              proposal["strokes"],g["medians"],proposal["medians"],strict=True),1) if (a,u)!=(b,v)}
        signed[k]=dict(base_sha256=q[k]["source_sha256"],changes=diff,proposals=edits)
    save(EDIT,signed)
    print("候选",len(signed),"".join(signed),flush=True)


def submit(q,table,*,implementation=None,TARGET=TARGET,EDIT=EDIT,NOTES=NOTES,tracker=status,sources=latest):
    if implementation is None:
        from bench.book.review_neck import rebuild as implementation
    contact_evidence(q,TARGET=TARGET)
    records=report(q,table,root=TARGET,edits=EDIT,notes=NOTES,implementation=implementation,sources=sources)
    for k,r in records.items():
        rel=f"paired/{k}.json"
        pair=read(TARGET/rel)
        assert all(pair[v]==r[v] for v in ("source_sha256","glyph_sha256"))
        images=sorted({t[p] for t in pair["contacts"]for p in ("before","after")})
        r["evidence"].extend([rel,*images])
    save(TARGET/"records.json",records)
    n=sum(t["changed"] for t in records.values())
    tracker(q,"".join(records),len(records),n,"done")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--initialize",action="store_true")
    parser.add_argument("--generate",action="store_true")
    parser.add_argument("--report",action="store_true")
    args=parser.parse_args()
    table=read(ROOT/"data/catalog.json")["characters"]
    q=initialize() if args.initialize else read(TARGET/"queue.json")
    if args.initialize:
        prepare(q,table,True)
    if args.generate:
        generate(q)
        prepare(q,table,False)
    if args.report:
        submit(q,table)
