"""Bind witness routing tags to current local documents without copying scores."""
from collections import Counter
from pathlib import Path
from draft_shapes import BOOK, ROOT, read, write, digest, file_key
from draft_shapes2_rebase import latest

OUT=BOOK/"shapes3"


def progress(keys,*,done=0,total,skipped=0,changed=0,stage="核对最新父稿",state="working"):
    write(BOOK/"agents/drafts.json",dict(stage=stage,task="端部重复用墨复查",upstream="落盘稿件",
        released=total,prior_extra=904,phase="verify",done=done,total=total,changed=changed,
        skipped=skipped,status=state,keys="".join(keys)[:8]))


def build():
    jobs=read(OUT/"routing.json")
    versions=latest(jobs)
    queue={}
    deferred={}
    for k in jobs:
        if k not in versions:
            deferred[k]="主流程复核或父稿冲突"
            continue
        p=versions[k].resolve()
        if "repairs" in p.parts or not p.is_relative_to(ROOT):
            deferred[k]="主流程复核"
            continue
        src=BOOK/f"witnesses/{file_key(k)}.json"
        notes=read(src)
        sites=[issue["strokes"] for issue in notes["issues"] if issue["kind"]=="端部重复用墨"]
        if not sites:
            deferred[k]="上游已更新，端部疑点已消除"
            continue
        sha=digest(p.read_bytes())
        browser=BOOK/f"postflight/records/{file_key(k)}.json"
        post=read(browser) if browser.is_file() else {}
        protected=post.get("sha256")==sha and post.get("unchanged") is False
        target=sorted({i for s in sites for i in s})
        queue[k]=dict(file=str(p.relative_to(ROOT)),source_glyph_sha256=sha,
            source_file_group=p.parents[1].name,router_sha256=notes.get("sha256"),
            witness_source_current=sha==notes.get("sha256"),pairs=sites,affected=target,
            browser_modified=protected)
    write(OUT/"queue.json",queue)
    write(OUT/"deferred.json",deferred)
    write(OUT/"workload.json",dict(total=len(queue),deferred=len(deferred),
        sources=Counter(row["source_file_group"] for row in queue.values()),
        browser_protected=sum(row["browser_modified"] for row in queue.values()),
        pairs=sum(len(row["pairs"]) for row in queue.values()),
        updated=sum(not row["witness_source_current"] for row in queue.values())))
    progress(queue,total=len(queue),skipped=len(deferred),stage="端部交会对照")


if __name__=="__main__":
    build()
