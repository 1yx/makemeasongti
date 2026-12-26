"""Versioned whole-table search for additional local proposal opportunities.

No automatic pass or rejection. Output is a review list and exact signatures.
"""
import argparse
from collections import Counter,defaultdict
import json
from pathlib import Path
import time
from bench.book.review_ragged import ROOT,existing,allowed,read,write,sha,card
from bench.book.review_clean import cleanup
from bench.book.review_branch import rebuild as branches
from bench.book.review_more_joins import rebuild as heads

TARGET=ROOT/"review20"


def snapshot():
    TARGET.mkdir(exist_ok=True,parents=True)
    files,omitted=existing()
    data={}
    units={}
    rows=Counter()
    label="全表核查旧方格及独立片段"
    chars="".join(files)
    for z,(k,path)in enumerate(files.items()):
        assert allowed(path)
        if z%160==0:
            card(len(files),z,chars[z:],label=label,prior=1576)
        payload=path.read_bytes()
        g=json.loads(payload)
        raw_file=ROOT/f"data/font-inputs/{ord(k):x}.json"
        table=dict(path=str(path),glyph_sha256=sha(payload),ink_sha256=sha(raw_file.read_bytes()),
                   stroke_count=len(g["strokes"]))
        rows["strokes"]+=table["stroke_count"]
        data[k]=table
        spans=[]
        for n,u in enumerate(g["strokes"],1):
            if " M "not in u:
                continue
            core,count=cleanup(u)
            spans.append(dict(stroke=n,squares=count,parts=u.count(" M ")))
            rows["square_strokes"if count else "other_strokes"]+=1
            rows["squares"]+=count
        if spans:
            units[k]=dict(**table,details=spans)
    card(len(files),len(files),chars[-8:],"done",label,1576)
    write(TARGET/"scan-inputs.json",data)
    write(TARGET/"pieces.json",units)
    write(TARGET/"scope.json",dict(available=len(files),omitted=omitted,with_parts=len(units),**rows))
    print("版本与范围",len(files),omitted,len(units),dict(rows),flush=True)


def load(k,row):
    p=Path(row["path"])
    assert allowed(p)
    source=p.read_bytes()
    data=(ROOT/f"data/font-inputs/{ord(k):x}.json").read_bytes()
    assert sha(source)==row["glyph_sha256"] and sha(data)==row["ink_sha256"]
    return json.loads(source),json.loads(data)["path"]


def propose():
    data=read(TARGET/"scan-inputs.json")
    label="原弧与接缝全表复查"
    chars="".join(data)
    cache=TARGET/"opportunities.json"
    out={}
    start=time.time()
    prev=read(cache)if cache.exists()else {}
    for z,(k,row)in enumerate(data.items()):
        if z%96==0:
            card(len(data),z,chars[z:],label=label,prior=1576)
        if k in prev and row["glyph_sha256"]==prev[k]["glyph_sha256"] and row["ink_sha256"]==prev[k]["ink_sha256"]:
            out[k]=prev[k]
        else:
            g,raw=load(k,row)
            items={}
            for labeler,operation in (("branches",branches),("heads",heads)):
                h,events=operation(g,raw)
                findings=[item for item in events if item["kind"]!="复原文津字形"]
                if findings:
                    items[labeler]=dict(items=findings,stable=h==operation(h,raw)[0])
            out[k]=dict(**row,groups=items)
        if z%480==479:
            write(cache,out)
            print("进度",len(out),sum(bool(r["groups"])for r in out.values()),round(time.time()-start,2),flush=True)
    write(cache,out)
    card(len(data),len(data),chars[-8:],"done",label,1576)
    found={k:t for k,t in out.items()if t["groups"]}
    write(TARGET/"opportunity-list.json",found)
    print("待看",len(found),"".join(found),flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--snapshot",action="store_true")
    parser.add_argument("--propose",action="store_true")
    args=parser.parse_args()
    if args.snapshot:
        snapshot()
    if args.propose:
        propose()
