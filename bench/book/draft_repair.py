"""Freeze the next subset of rejected or still pending layout jobs.

This manages work allocation only. It never changes segmentation or QA policy.
"""
import os
os.environ["BOOK_DRAFT_GROUP"]="repairs"

from draft_edit import read,save,bind,source,OUT,BOOK,digest
from draft_candidates import stage,qa_run
from draft_publish import publish
from draft_draw import sheet
from pathlib import Path
from collections import Counter
import argparse


def inventory():
    for label in ("empty","multi","hole"):
        for k in (BOOK/"batches"/(label+".txt")).read_text().strip():
            yield k,label


def retire_unstarted():
    """Keep all edited bindings frozen. Retire only untouched first-pass jobs
    when better inputs have appeared. Save the old digests in the ledger."""
    manifest=OUT/'manifest.json'
    if not manifest.exists():return
    bind()
    jobs=read(manifest)
    bound=read(OUT/'bound.json')
    changed=set()
    for file in ('edits.json','records.json'):
        if (OUT/file).exists():changed.update(read(OUT/file))
    retired=OUT/'retired.json'
    hist=read(retired) if retired.exists() else {}
    removed=[]
    for k,row in list(jobs.items()):
        f=BOOK/f'layouts/done/{k}.json'
        if not f.exists() or k in changed or row['folder']!='first':continue
        if (OUT/f'glyphs/{k}.json').exists() or (OUT/f'fixed/glyphs/{k}.json').exists():
            raise ValueError(('存在已落盘候选',k))
        hist[k]=dict(first=jobs.pop(k),binding=bound.pop(k),layout=read(f))
        removed.append(k)
    if removed:
        save(retired,hist)
        save(OUT/'bound.json',bound)
        save(manifest,jobs)
        print('未开始的首轮任务转至重切',''.join(removed))


def prepare(limit,omit):
    manifest=OUT/"manifest.json"
    old=read(manifest) if manifest.exists() else {}
    stats=Counter()
    groups={0:{},1:{}}
    for k,label in inventory():
        if k in old or k in omit:
            stats["already_assigned"]+=1
            continue
        done=BOOK/f"layouts/done/{k}.json"
        tier=0 if done.exists() else 1
        folder="layouts" if tier==0 else "first"
        job=read(BOOK/f"{folder}/done/{k}.json")
        if job.get("cut"):
            stats["layout_cut"]+=1
            continue
        d=BOOK/f"{folder}/detail/{k}.json"
        if digest(d)!=job.get("detail"):raise ValueError(("重切明细版本变化",k))
        detail=read(d)
        assert not detail["outline_gate"]["passed"]
        groups[tier][k]=dict(folder=folder,category=label,
                             digest=job["detail"],positions=[i+1 for i,t in enumerate(detail["parts"]) if t!=1])
        stats[folder]+=1
    todo=groups[0]|groups[1]
    if limit is None:limit=len(groups[0])
    keys=''.join(list(todo)[:limit])
    save(manifest,old|{k:todo[k]for k in keys})
    bind()
    print("本批前",dict(stats),"累计分配",len(old)+len(keys),"本批",keys)
    return keys


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("--next",type=int)
    ap.add_argument("--omit",default='')
    ap.add_argument("--draw")
    ap.add_argument("--chars")
    ap.add_argument("--raw",action="store_true")
    ap.add_argument("--refresh",action="store_true")
    args=ap.parse_args()
    if args.refresh:retire_unstarted()
    ks=args.chars if args.chars else prepare(args.next,args.omit)
    if ks and args.draw:
        for j in range(0,len(ks),16):sheet(ks[j:j+16],args.draw+str(j//16+1),size=265,number=True)
    if ks and args.raw:
        batch=OUT/"pass0"
        for k in ks:
            row=read(source()[k]/f"detail/{k}.json")
            if any(n!=1 for n in row['parts']):raise ValueError("未成单笔 "+k)
            stage(batch,k,row,row["review_outlines"],row["guides"],dict(origin="stored-cut"))
        qa_run(batch,ks)
        publish(ks)
