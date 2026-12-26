"""Terminal contact review. Alerts supply a queue and stroke numbers only."""
from pathlib import Path
import argparse
from collections import Counter
from shutil import copyfile
from bench.book.review_residual import prepare_all,panels,report,browser_repeat,ready
from bench.book.review_contrast import save
from bench.book.review_overlap import latest
from bench.book.review_evidence import ROOT,read,sha,poly

TARGET=ROOT/"review13"
NOTES=Path(__file__).with_name("review_terminal_notes.json")
EDIT=Path(__file__).with_name("review_terminal_edits.json")
LABELS=["回锋末端沿邻竖下行","横画中途沿端部斜切","笔身侧面伸入相邻起笔",
        "横端随竖向接触边折出","收笔进入相邻横画","接触边超出竖段端点","框角越过竖轴"]


def status(q,keys,done=0,changed=0,mode="working"):
    save(ROOT/"agents/review.json",dict(stage="逐笔复核",task="回锋和邻笔端部归属",
        upstream="分笔播放、文津原墨与参考字体",total=len(q),released=len(q),
        done=done,changed=changed,status=mode,prior_extra=1298,phase="verify",keys=keys[:8]))


def initialize(table):
    TARGET.mkdir(exist_ok=True,parents=True)
    paths=latest()
    batch=read(ROOT/"remaining-current.json")
    filtered={k:r for k,r in batch.items() if set(LABELS) & set(r["reasons"])}
    order=sorted(filtered,key=lambda k:min(LABELS.index(t) for t in filtered[k]["reasons"] if t in LABELS))
    q={}
    hints={}
    for k in order:
        p=paths[k]
        pairs=[t["strokes"] for t in filtered[k]["proof"] if t["kind"] in LABELS]
        hints[k]=sorted(set(n for pair in pairs for n in pair))
        q[k]=dict(source=str(p),source_sha256=sha(p.read_bytes()),tier=table[k]["tier"],
                  focus=hints[k],pairs=pairs,alerts=sorted(set(LABELS) & set(filtered[k]["reasons"])))
    save(TARGET/"hints.json",hints)
    save(TARGET/"queue.json",q)
    status(q,"".join(q))
    print(len(q),"".join(q),flush=True)
    return q


def initial(q,table):
    prepare_all(q,table,initial=True,TARGET=TARGET,EDIT=EDIT,option="--review13")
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
        subprocess.run(["node",f"bench/book/{script}.mjs","--review13-source"],check=True)
    panels(q,TARGET=TARGET)


def generate(subset,queue):
    from bench.book.review_cap import rebuild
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


def details(rows,table):
    """Render side-by-side comparisons for requested and additional contacts."""
    from bench.book.review_overlap import panels as pair_panels
    proposals=read(EDIT)
    alternate={}
    mapping={}
    index=0
    for k,t in rows.items():
        pairs=[list(pair) for pair in t["pairs"] if len(pair)==2]
        for proposal in proposals.get(k,{}).get("proposals",[]):
            ids=proposal["strokes"]
            for item in ids[1:]:
                pair=[ids[0],item]
                if pair not in pairs and pair[::-1] not in pairs:
                    pairs.append(pair)
        alternate[k]=dict(pairs=pairs)
        mapping[k]=[]
        for pair in pairs:
            mapping[k].append(dict(pair=pair,before=f"repair-before-{index//12:02d}.png",
                                    after=f"repair-after-{index//12:02d}.png",position=index%12+1))
            index+=1
    for original in (True,False):
        pair_panels(dict(ready(rows)),table,original,alternate=alternate,TARGET=TARGET)
    save(TARGET/"contacts.json",mapping)


def prepare(subset,table):
    prepare_all(subset,table,TARGET=TARGET,EDIT=EDIT,option="--review13")
    panels(subset,True,TARGET=TARGET)
    browser_repeat(TARGET=TARGET,option="--review13")
    details(subset,table)


def submit(queue,subset,table):
    from bench.book.review_cap import rebuild
    records=report(subset,table,root=TARGET,edits=EDIT,notes=NOTES,implementation=rebuild)
    n=sum(t["changed"] for t in records.values())
    rest=[k for k in queue if k not in records]
    status(queue,"".join((rest or list(records))),len(records),n,"working" if rest else "done")


def reference_cases(keys):
    """Run the same candidate generator against independently picked controls."""
    from bench.book.review_cap import rebuild
    result={}
    inventory=read(ROOT/"manifest.json")
    for k in dict.fromkeys(keys):
        p=Path(inventory[k])
        original=read(p)
        source=ROOT/f"data/font-inputs/{ord(k):x}.json"
        raw=read(source)["path"]
        copy,cases=rebuild(original,raw)
        removed=[a for a in cases if a["kind"]=="复原文津字形"]
        events=[a for a in cases if a["kind"]!="复原文津字形"]
        reverse={**original,"char":"∎"}
        independent=rebuild(reverse,raw)[0]
        result[k]=dict(source=str(p),sha256=sha(p.read_bytes()),font_sha256=sha(source.read_bytes()),
                       contact_changes=events,cleanup_count=len(removed),
                       repeat_identical=copy==rebuild(copy,raw)[0],
                       renamed_identical=copy==dict(independent,char=k))
    save(TARGET/"controls.json",result)
    print("同类字",len(result),"发生交口改动","".join(k for k,v in result.items() if v["contact_changes"]),flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--initialize",action="store_true")
    parser.add_argument("--refresh",action="store_true")
    parser.add_argument("--generate",action="store_true")
    parser.add_argument("--report",action="store_true")
    parser.add_argument("--controls",help="本轮以外的同类字，用于观察规则是否影响其他接点")
    args=parser.parse_args()
    table=read(ROOT/"data/catalog.json")["characters"]
    q=initialize(table) if args.initialize else read(TARGET/"queue.json")
    if args.controls:
        reference_cases(args.controls)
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
