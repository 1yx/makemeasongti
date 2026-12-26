"""Inspect remaining overlaps between the latest stroke versions."""
from pathlib import Path
import argparse
from bench.book.review_pending import generate,prepare,submit,read,latest,save,sha,ROOT
from bench.book.review_shared import LABELS

TARGET=ROOT/"review16"
NOTES=Path(__file__).with_name("review_handoff_notes.json")
EDIT=Path(__file__).with_name("review_handoff_edits.json")


def status(queue,keys,done=0,changed=0,mode="working"):
    save(ROOT/"agents/review.json",dict(stage="逐笔复核",task="相邻笔头与重叠处复查",
         upstream="最新稿件、文津原墨与轨迹",total=len(queue),released=len(queue),
         done=done,changed=changed,status=mode,prior_extra=1439,phase="verify",keys=keys[:8]))


def initialize():
    TARGET.mkdir(exist_ok=True,parents=True)
    paths=latest()
    earlier=read(ROOT/"review14/queue.json")
    other=read(ROOT/"review15/queue.json")
    batch=read(ROOT/"remaining-after-review14.json")
    later=read(ROOT/"remaining-independent-05.json")
    requested={k:t for k,t in later.items()if set(t["reasons"])&LABELS}
    batch.update(requested)
    queue={}
    for k,row in batch.items():
        if k not in requested and (k not in earlier or k in other or not (set(row["reasons"]) & LABELS)):
            continue
        path=paths[k]
        pairs=list(dict.fromkeys(tuple(p["strokes"])for p in row["proof"]if p["kind"]in LABELS))
        checked={tuple(sorted(p)) for p in other.get(k,{}).get("pairs",[])}
        assert all(len(t)==2 for t in pairs)
        queue[k]=dict(source=str(path),source_sha256=sha(path.read_bytes()),pairs=pairs,
                      previous_control=all(tuple(sorted(p))in checked for p in pairs),
                      focus=sorted({n for pair in pairs for n in pair}))
    if (TARGET/"additional.json").is_file():
        for k,pairs in read(TARGET/"additional.json").items():
            path=paths[k]
            queue[k]=dict(source=str(path),source_sha256=sha(path.read_bytes()),pairs=pairs,
                          focus=sorted({n for pair in pairs for n in pair}))
    save(TARGET/"hints.json",{k:r["focus"]for k,r in queue.items()})
    save(TARGET/"queue.json",queue)
    status(queue,"".join(queue))
    print(len(queue),"".join(queue),flush=True)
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
        from bench.book.review_landing import rebuild
        if args.generate:
            generate(q,implementation=rebuild,EDIT=EDIT)
            prepare(q,table,False,TARGET=TARGET,EDIT=EDIT)
        if args.report:
            submit(q,table,implementation=rebuild,TARGET=TARGET,EDIT=EDIT,NOTES=NOTES,tracker=status)
