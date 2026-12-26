"""Review paired contact areas using the last saved, versioned glyphs."""
from collections import Counter
from pathlib import Path
from shutil import copyfile
import argparse
from shapely.geometry import LineString,Point
from bench.book.review_residual import prepare_all,panels,report,browser_repeat,ready
from bench.book.review_contrast import save
from bench.book.review_overlap import latest,panels as pair_panels,location
from bench.book.review_evidence import ROOT,read,sha,poly

TARGET=ROOT/"review14"
NOTES=Path(__file__).with_name("review_shared_notes.json")
EDIT=Path(__file__).with_name("review_shared_edits.json")
LABELS={"端部重复用墨","重叠区两笔未相交","两笔首尾共用实心区","中线共走"}


def status(q,keys,done=0,changed=0,mode="working"):
    save(ROOT/"agents/review.json",dict(stage="逐笔复核",task="重复用墨与笔画交接",
        upstream="当前稿逐笔轨迹、文津原字与参考笔形",total=len(q),released=len(q),
        done=done,changed=changed,status=mode,prior_extra=1327,phase="verify",keys=keys[:8]))


def near_contacts(g,n):
    """Find the largest actual ink contacts for a single localized stroke."""
    areas=[poly(t) for t in g["strokes"]]
    a=areas[n-1]
    size=[((a&b).area,i) for i,b in enumerate(areas,1) if n!=i and a.intersects(b)]
    return [[n,i] for _,i in sorted(size,reverse=True)[:3]]


def initialize(table):
    TARGET.mkdir(exist_ok=True,parents=True)
    paths=latest()
    batch=read(ROOT/"remaining-shapes4.json")
    filtered={k:r for k,r in batch.items() if LABELS & set(r["reasons"])}
    q={}
    hints={}
    for k in sorted(filtered,key=lambda k:table[k]["tier"]!=1):
        v=filtered[k]
        p=paths[k]
        h=sha(p.read_bytes())
        localized=list(dict.fromkeys(tuple(t["strokes"]) for t in v["proof"] if t["kind"] in LABELS))
        hints[k]=sorted(set(n for pair in localized for n in pair))
        pairs=[list(pair) for pair in localized if len(pair)==2]
        for focus in localized:
            if len(focus)==1:
                pairs.extend(near_contacts(read(p),focus[0]))
        q[k]=dict(source=str(p),source_sha256=h,tier=table[k]["tier"],
                  previous_sha256=v["source"],previous=v["glyph"],focus=hints[k],
                  pairs=pairs,alerts=sorted(LABELS & set(v["reasons"])))
    save(TARGET/"hints.json",hints)
    save(TARGET/"queue.json",q)
    status(q,"".join(q))
    print(len(q),sum(len(v["pairs"])for v in q.values()),"".join(q),flush=True)
    print("底稿更新",[(k,v["source"])for k,v in q.items() if v["source_sha256"]!=v["previous_sha256"]],flush=True)
    return q


def inspect(q,table,initial):
    rows=dict(ready(q))
    if initial:
        directory=TARGET/"source"
        directory.mkdir(exist_ok=True)
    prepare_all(q,table,initial=initial,TARGET=TARGET,EDIT=EDIT,option="--review14")
    pair_panels(rows,table,initial,TARGET=TARGET)
    panels(q,not initial,TARGET=TARGET)
    if initial:
        for path in [TARGET/"canvas.json",*TARGET.glob("strip-*.png")]:
            copyfile(path,directory/path.name)
    else:
        browser_repeat(TARGET=TARGET,option="--review14")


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
        subprocess.run(["node",f"bench/book/{script}.mjs","--review14-source"],check=True)
    panels(q,TARGET=TARGET)


def generate(subset,queue):
    from bench.book.review_boundary import rebuild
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


def details(rows,table,*,TARGET=TARGET,EDIT=EDIT):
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
    prepare_all(subset,table,TARGET=TARGET,EDIT=EDIT,option="--review14")
    panels(subset,True,TARGET=TARGET)
    browser_repeat(TARGET=TARGET,option="--review14")
    details(subset,table)


def contact_evidence(subset,*,TARGET=TARGET):
    """Quantify each contact separately from the candidate generator."""
    detail=read(TARGET/"contacts.json")
    root=TARGET/"paired"
    root.mkdir(exist_ok=True)
    for k,ref in subset.items():
        src=Path(ref["source"])
        dst=TARGET/f"glyphs/{k}.json"
        paths=[read(src),read(dst)]
        anchors=read(ROOT/f"data/font-inputs/{ord(k):x}.json")["path"]
        from bench.book.review_join import segments,end
        corners={end(e)for part in anchors.split("M")[1:]for e in segments("M "+part.strip(" Z"))}
        rows=[]
        for item in detail[k]:
            i,j=item["pair"]
            states=[]
            for g in paths:
                a,b=(poly(g["strokes"][z-1])for z in (i,j))
                axis,other=(LineString(g["medians"][z-1])for z in (i,j))
                shared=a&b
                if shared.is_empty:
                    nearby=[]
                    center=None
                    bounds=None
                else:
                    nearby=sorted(p for p in corners if Point(p).distance(shared)<.1)
                    center=[round(t,3)for t in shared.centroid.coords[0]]
                    bounds=[round(t,3)for t in shared.bounds]
                states.append(dict(original_ink_nodes=nearby,center=center,bounds=bounds,
                    paired_ink_px2=round(shared.area/(10.24**2),5),
                    observed_centerlines_meet=axis.intersects(other),
                    starts=[list(axis.coords[0]),list(other.coords[0])],
                    ends=[list(axis.coords[-1]),list(other.coords[-1])],
                    observed_travel_in_neighbor_px=[round((axis&b).length/10.24,4),
                                                    round((other&a).length/10.24,4)]))
            rows.append(dict(**item,original=states[0],saved=states[1]))
        save(root/f"{k}.json",dict(source_sha256=sha(src.read_bytes()),glyph_sha256=sha(dst.read_bytes()),
             coordinate_space="原字矢量单位，100网页像素对应1024矢量单位",contacts=rows))


def submit(queue,subset,table):
    from bench.book.review_boundary import rebuild
    contact_evidence(subset)
    records=report(subset,table,root=TARGET,edits=EDIT,notes=NOTES,implementation=rebuild)
    for k,r in records.items():
        rel=f"paired/{k}.json"
        pair=read(TARGET/rel)
        assert all(pair[v]==r[v] for v in ("source_sha256","glyph_sha256"))
        panels=sorted({t[p] for t in pair["contacts"]for p in ("before","after")})
        r["evidence"].extend([rel,*panels])
    save(TARGET/"records.json",records)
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
        inspect(q,table,True)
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
