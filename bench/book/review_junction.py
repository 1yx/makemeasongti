"""Independent visual investigation and reproduction of crossing candidates."""
import argparse
from collections import Counter
from pathlib import Path
from shutil import copyfile
from bench.book.review_residual import prepare_all,panels,report,browser_repeat,ready
from bench.book.review_contrast import save
from bench.book.review_overlap import latest
from bench.book.review_evidence import ROOT,read,sha,poly


TARGET=ROOT/"review12"
NOTES=Path(__file__).with_name("review_junction_notes.json")
EDIT=Path(__file__).with_name("review_junction_edits.json")
LABELS={"交叉区竖段未直连原字四角","交叉区横段未完整贯穿","竖身左缘反向尖角","竖边接缝拓扑断开"}


def status(q,keys,done=0,changed=0,mode="working"):
    save(ROOT/"agents/review.json",dict(stage="逐笔复核",task="一级字优先核对横竖贯穿",
        upstream="当前笔身轮廓、中线与原墨",total=len(q),released=len(q),
        done=done,changed=changed,status=mode,prior_extra=1192,phase="verify",keys=keys[:8]))


def initialize(table):
    TARGET.mkdir(exist_ok=True,parents=True)
    paths=latest()
    batch=read(ROOT/"remaining-independent-01.json")
    filtered={k:r for k,r in batch.items() if LABELS & set(r["reasons"])}
    order=sorted(filtered,key=lambda k:table[k]["tier"]!=1)
    q={}
    hints={}
    for k in order:
        p=paths[k]
        ids=[i for t in filtered[k]["proof"] if t["kind"] in LABELS for i in t["strokes"]]
        hints[k]=sorted(set(ids))
        q[k]=dict(source=str(p),source_sha256=sha(p.read_bytes()),tier=table[k]["tier"],
                  focus=hints[k],alerts=sorted(LABELS & set(filtered[k]["reasons"])))
    save(TARGET/"hints.json",hints)
    save(TARGET/"queue.json",q)
    status(q,"".join(q))
    print(len(q),Counter(v["tier"] for v in q.values()),flush=True)
    return q


def initial(q,table):
    prepare_all(q,table,initial=True,TARGET=TARGET,EDIT=EDIT,option="--junction")
    panels(q,TARGET=TARGET)
    stage=TARGET/"source"
    stage.mkdir(exist_ok=True)
    for path in [TARGET/"canvas.json",*TARGET.glob("strip-*.png")]:
        copyfile(path,stage/path.name)


def refresh(q,table):
    """Refresh changed upstream glyphs without overwriting delivered edits."""
    import subprocess
    from bench.book.review_solid import prepare as extract
    paths=latest()
    submitted=read(TARGET/"records.json") if (TARGET/"records.json").exists() else {}
    for k,v in q.items():
        latest_hash=sha(paths[k].read_bytes())
        if latest_hash in (v["source_sha256"],submitted.get(k,{}).get("glyph_sha256")):
            continue
        if k in submitted:
            raise ValueError(k+" 已提交的稿件后来有改动")
        print("更新底稿",k,str(paths[k]),flush=True)
        v.update(source=str(paths[k]),source_sha256=latest_hash)
    save(TARGET/"queue.json",q)
    stage=TARGET/"source"
    extract(dict(ready(q)),{},table,stage)
    save(stage/"boards.json",list(q))
    for script in ("review_strips","review_canvas"):
        subprocess.run(["node",f"bench/book/{script}.mjs","--junction-source"],check=True)
    panels(q,TARGET=TARGET)


def generate(subset,queue):
    from bench.book.review_continuation import rebuild
    signed={}
    prior=read(TARGET/"records.json") if (TARGET/"records.json").exists() else {}
    for index,(k,(p,_)) in enumerate(ready(subset),1):
        g=read(p)
        raw=read(ROOT/f"data/font-inputs/{ord(k):x}.json")["path"]
        proposal,edits=rebuild(g,raw)
        if k in prior and proposal!=read(TARGET/f"glyphs/{k}.json"):
            raise ValueError(k+" 已提交稿的生成结果发生变化")
        if not edits:
            continue
        diff={n:dict(path=b,median=v) for n,(a,b,u,v) in enumerate(zip(g["strokes"],
            proposal["strokes"],g["medians"],proposal["medians"],strict=True),1) if (a,u)!=(b,v)}
        signed[k]=dict(base_sha256=subset[k]["source_sha256"],changes=diff,proposals=edits)
        if index>len(prior):
            status(queue,"".join(list(subset)[index-1:]),len(subset),len(signed))
    save(EDIT,signed)
    print("候选",len(signed),"".join(signed),flush=True)


def prepare(subset,table):
    prepare_all(subset,table,TARGET=TARGET,EDIT=EDIT,option="--junction")
    panels(subset,True,TARGET=TARGET)
    browser_repeat(TARGET=TARGET,option="--junction")


def submit(queue,subset,table):
    from bench.book.review_continuation import rebuild
    records=report(subset,table,root=TARGET,edits=EDIT,notes=NOTES,implementation=rebuild)
    n=sum(t["changed"] for t in records.values())
    rest=[k for k in queue if k not in records]
    status(queue,"".join((rest or list(records))),len(records),n,"working" if rest else "done")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--initialize",action="store_true")
    parser.add_argument("--refresh",action="store_true")
    parser.add_argument("--generate",action="store_true")
    parser.add_argument("--report",action="store_true")
    args=parser.parse_args()
    table=read(ROOT/"data/catalog.json")["characters"]
    q=initialize(table) if args.initialize else read(TARGET/"queue.json")
    if args.initialize:
        initial(q,table)
    if args.refresh:
        refresh(q,table)
    if args.generate or args.report:
        notes=read(NOTES)
        subset={k:v for k,v in q.items() if k in notes}
        assert list(q)[:len(subset)]==list(subset)
        if args.generate:
            generate(subset,q)
            prepare(subset,table)
        if args.report:
            submit(q,subset,table)
