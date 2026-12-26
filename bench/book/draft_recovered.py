"""Review the *published* recovered files in a separate versioned workspace.

The task ledger tracks inspection and editing. It is never an acceptance list.
Inputs are only copied after both the glyph and QA digests have been matched.
"""
import os
os.environ["BOOK_DRAFT_GROUP"]="recovered_review"
from draft_edit import BOOK, OUT, DATA, read, save, digest, bind
from draft_publish import publish, copy_file
from draft_draw import sheet
from pathlib import Path
import argparse

SRC=BOOK/"recovered"
STATUS=BOOK/"agents/drafts.json"

def read_or_empty(path):
    return read(path) if path.exists() else {}

def inventory():
    other=(set(read_or_empty(BOOK/"review4/records.json"))|
           set(read_or_empty(BOOK/"order/variants/records.json"))|
           set(read_or_empty(BOOK/"repairs/records.json"))|
           {p.name[:-8] for p in (BOOK/"solid/detail").glob("*-qa.json")})
    return {p.stem:read(p) for p in sorted((SRC/"done").glob("*.json"))
            if p.stem not in other}

def status(chars="",state="working"):
    current=inventory()
    records=read_or_empty(OUT/"records.json")
    count=len(current)
    ready=set(current)&set(records)
    progress=dict(stage="逐笔复核",task="重切稿复查",upstream="重切后四象限对照",
                  released=count,prior_extra=len(read_or_empty(BOOK/"repairs/records.json")),
                  phase="verify",done=len(ready),total=count,
                  changed=sum(bool(records[k]["changed"]) for k in ready),
                  status=state,keys=chars[:8])
    save(STATUS,progress)
    print(progress,flush=True)

def stage():
    manifest=OUT/"manifest.json"
    jobs=read_or_empty(manifest)
    chars=""
    for k,job in inventory().items():
        glyph=SRC/f"glyphs/{k}.json"
        meta=SRC/f"detail/{k}.json"
        qa=SRC/f"detail/{k}-qa.json"
        check=SRC/f"detail/{k}-check.json"
        original=read(glyph)
        d=read(meta)
        verdict=read(qa)
        assert k==job["char"]==original["char"]
        assert digest(glyph)==job["sha256"]==verdict["verdict"]["glyph_sha256"]
        assert digest(qa)==job["qa"] and "quad_checks" in verdict
        assert d["outline_gate"]["passed"]
        record=dict(folder="recovered_review/pass0",detail_sha256=digest(meta),
                    glyph_sha256=job["sha256"],qa_sha256=job["qa"])
        if k in jobs:
            if jobs[k]!=record:raise ValueError("重切版本已变 "+k)
            continue
        d.update(review_outlines=original["strokes"],guides=original["medians"],
                 review_source_sha256=job["sha256"],review_source_detail=record["detail_sha256"],
                 original_guides=d["guides"])
        for p in (glyph,qa,check):
            copy_file(p,OUT/"pass0"/p.relative_to(SRC))
        save(OUT/"pass0"/meta.relative_to(SRC),d)
        jobs[k]=record
        chars+=k
    save(manifest,jobs)
    bind()
    print("新增",len(chars),chars,flush=True)
    return chars


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument('--prepare',action="store_true")
    p.add_argument('--keys',default='')
    p.add_argument('--draw')
    p.add_argument('--publish')
    p.add_argument('--state',choices=['working','waiting','done'],default='working')
    a=p.parse_args()
    chars=stage() if a.prepare else a.keys
    if a.publish:
        if set(a.publish)-set(inventory()):raise ValueError("已有任务处理")
        publish(a.publish)
    status(a.keys or chars,a.state)
    if a.draw:
        for i in range(0,len(chars),16):
            shot=chars[i:i+16]
            sheet(shot,a.draw+str(1+i//16),size=248,number=True)
            print("图",1+i//16,shot,flush=True)
