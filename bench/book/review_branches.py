"""Produce isolated branch candidates and sign their comparison material."""
import argparse
from pathlib import Path
from bench.book.review_pending import prepare,generate,read,save,submit,sha,ROOT
from bench.book.review_ragged import existing,allowed
from bench.book.review_shared import near_contacts
from bench.book.review_branch import rebuild

TARGET=ROOT/"review18"
EDIT=Path(__file__).with_name("review_branch_edits.json")
NOTES=Path(__file__).with_name("review_branch_notes.json")


def status(queue,keys,done=0,changed=0,mode="working"):
    save(ROOT/"agents/review.json",dict(stage="逐笔复核",task="交口与回退修订复测",
        upstream="原字与落盘轮廓",total=len(queue),released=len(queue),done=done,changed=changed,
        status=mode,phase="verify",prior_extra=1506,keys=keys[:8]))


def sources():
    return existing()[0]


def initialize(keys,*,implementation=rebuild,target=TARGET,tracker=status,paths=None):
    paths=sources()if paths is None else paths
    queue={}
    for k in keys:
        if k not in paths:
            continue
        path=paths[k]
        assert allowed(path)
        g=read(path)
        raw=read(ROOT/f"data/font-inputs/{ord(k):x}.json")["path"]
        h,events=implementation(g,raw)
        if not events:
            continue
        if implementation(h,raw)[0]!=h:
            raise ValueError(k+" 几何重放发生变化")
        focus=sorted({n for t in events for n in t["strokes"]})
        pairs={}
        for t in events:
            ids=t["strokes"]
            if len(ids)>1:
                for n in ids[1:]:
                    pairs[tuple(sorted((ids[0],n)))]=(ids[0],n)
        if not pairs:
            for n in focus:
                for pair in near_contacts(g,n):
                    pairs[tuple(sorted(pair))]=pair
        if not pairs:
            from bench.book.review_evidence import poly
            i=focus[0]
            a=poly(g["strokes"][i-1])
            v=min((a.distance(poly(u)),j)for j,u in enumerate(g["strokes"],1)if i!=j)[1]
            pairs[(i,v)]=(i,v)
        queue[k]=dict(source=str(path),source_sha256=sha(path.read_bytes()),focus=focus,pairs=list(pairs.values()))
    target.mkdir(exist_ok=True,parents=True)
    save(target/"hints.json",{k:t["focus"]for k,t in queue.items()})
    save(target/"queue.json",queue)
    tracker(queue,"".join(queue))
    print(len(queue),"".join(queue),flush=True)
    return queue


def run(q,initial,make,report,*,implementation=rebuild,target=TARGET,edits=EDIT,notes=NOTES,tracker=status):
    table=read(ROOT/"data/catalog.json")["characters"]
    if initial:
        prepare(q,table,True,TARGET=target,EDIT=edits)
    if make:
        generate(q,implementation=implementation,EDIT=edits)
        tracker(q,"".join(q),len(q),len(q))
        prepare(q,table,False,TARGET=target,EDIT=edits)
    if report:
        submit(q,table,implementation=implementation,TARGET=target,EDIT=edits,NOTES=notes,tracker=tracker,sources=sources)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--prepare",action="store_true")
    parser.add_argument("--report",action="store_true")
    args=parser.parse_args()
    if args.prepare:
        keys=dict.fromkeys([*read(TARGET/"structural.json"),*(t["char"] for name in
               ("return","deep","long","median","notch")for t in read(TARGET/f"plates/{name}.json"))])
        q=initialize(keys)
    else:
        q=read(TARGET/"queue.json")
    run(q,args.prepare,args.prepare,args.report)
