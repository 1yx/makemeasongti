"""Route unrepeated stroke-shape readings. No QA data reaches geometry edits."""
from collections import Counter
from pathlib import Path
from draft_ownership import BOOK, ROOT, file_key, digest, read, write

OUT=BOOK/"shapes"


def progress(keys, *, done=0, changed=0, total, skipped, state="working",stage="核对待查笔号"):
    write(BOOK/"agents/drafts.json",dict(stage=stage,task="笔形疑点复查",upstream="落盘稿件",
        released=total,prior_extra=327,phase="verify",done=done,total=total,changed=changed,
        skipped=skipped,status=state,keys="".join(keys)[:8]))


def old_ids(k,p,sha):
    r=BOOK/f"postflight/records/{file_key(k)}.json"
    post=read(r) if r.is_file() else {}
    changed=False
    if post.get("sha256")==sha:
        qa=post["qa"]
        changed=post.get("unchanged") is False
        source="postflight"
    else:
        q=p.parents[1]/f"detail/{k}-qa.json"
        qa=read(q) if q.is_file() else {}
        source="sidecar" if qa else "missing"
    return sorted(set(qa.get("verdict",{}).get("suspect_strokes",[]))),source,changed


def build():
    manifest=read(BOOK/"manifest.json")
    exclusions=set("".join(read(BOOK/"order5/queue.json")))|set(read(BOOK/"review8/queue.json"))
    queue={}
    deferred={}
    seen={}
    history=[read(BOOK/("review"+(str(i) if i>1 else ""))/"records.json")for i in range(1,8)]
    tasks=read(BOOK/"pending-why.json")
    prior=Counter()
    for k,flags in tasks.items():
        if k in exclusions or "stroke_shape" not in flags[-1] or "stroke_ownership" in flags[-1]:
            continue
        p=Path(manifest[k]).resolve()
        if not p.is_relative_to(ROOT) or "repairs" in p.parts:
            deferred[k]="主流程复核"
            continue
        sha=digest(p.read_bytes())
        ids,origin,browser=old_ids(k,p,sha)
        records=[v[k] for v in history if k in v]
        touched=sorted({i for row in records for i in row.get("strokes",[]) if isinstance(i,int)})
        missing=sorted(set(ids)-set(touched))
        if not records:
            group="未复查"
        elif missing:
            group="有未查笔号"
        elif not ids:
            group="未标笔号"
        else:
            group="已有复查"
        prior[group]+=1
        info=dict(file=str(p.relative_to(ROOT)),source_glyph_sha256=sha,queue_group=group,
                  suspect_ids=ids,uncovered=missing,history_strokes=touched,
                  prior_same_sha=any(row.get("glyph_sha256")==sha for row in records),
                  browser_modified=browser,qa_origin=origin)
        if group=="已有复查" and info["prior_same_sha"]:
            seen[k]=info
            continue
        queue[k]=info
    groups=["未复查","有未查笔号","未标笔号","已有复查"]
    keys=sorted(queue,key=lambda k:groups.index(queue[k]["queue_group"]))
    write(OUT/"queue.json",{k:queue[k] for k in keys})
    write(OUT/"deferred.json",deferred)
    write(OUT/"covered.json",seen)
    write(OUT/"workload.json",dict(total=len(queue),covered=len(seen),groups=prior,deferred=len(deferred),
        repeated_version=sum(r["prior_same_sha"] for r in queue.values()),
        browser_modified=sum(r["browser_modified"] for r in queue.values()),
        partial_strokes=sum(len(r["uncovered"])for r in queue.values()),
        sources=Counter(r["qa_origin"]for r in queue.values())))
    progress(keys,total=len(queue),skipped=len(deferred)+len(seen))


if __name__=="__main__":
    build()
