"""Queue the outstanding interior contacts by publication tier and source SHA."""
from collections import Counter
from pathlib import Path
from draft_shapes4 import BOOK, ROOT, read, write, digest, file_key
from draft_shapes2_rebase import latest

OUT=BOOK/"shapes7"
TASK="原字内部笔缘转折"


def progress(keys,*,done=0,total,skipped=0,changed=0,stage="核对一级字父稿",state="working"):
    write(BOOK/"agents/drafts.json",dict(stage=stage,task="内部笔缘独立复查",upstream="落盘稿件",
        released=total,prior_extra=1315,phase="verify",done=done,total=total,changed=changed,
        skipped=skipped,status=state,keys="".join(keys)[:8]))


def build():
    tasks=read(BOOK/"remaining-independent-04.json")
    routing={k:"review14 同轮复核" for k in read(BOOK/"review14/queue.json")}
    open_items={}
    jobs={k:v for k,v in tasks.items() if TASK in v["reasons"]}
    versions=latest([k for k in jobs if k not in routing])
    table=read(BOOK/"data/catalog.json")["characters"]
    queue={}
    deferred={}
    for k,note in jobs.items():
        if k in routing:
            deferred[k]=routing[k]
            continue
        if k not in versions:
            deferred[k]="主流程复核或父稿冲突"
            continue
        p=versions[k].resolve()
        if "repairs" in p.parts or not p.is_relative_to(ROOT):
            deferred[k]="主流程复核"
            continue
        # Numbers locate the views only. No audit geometry goes into proposals.
        sites=[z for z in note["proof"] if z["kind"]==TASK]
        sha=digest(p.read_bytes())
        browser=BOOK/f"postflight/records/{file_key(k)}.json"
        post=read(browser) if browser.is_file() else {}
        browser_changed=post.get("sha256")==sha and post.get("unchanged") is False
        if browser_changed and not post.get("complete"):
            deferred[k]="浏览器改稿尚未完成，主流程保留"
            continue
        target=sorted({z["affected"] for z in sites})
        pairs=list(dict.fromkeys(tuple(sorted(z["strokes"])) for z in sites))
        level=table[k]["tier"]
        queue[k]=dict(file=str(p.relative_to(ROOT)),source_glyph_sha256=sha,
            source_file_group=p.parents[1].name,tier=level,pairs=pairs,affected=target,
            browser_modified=browser_changed,postflight_checked_sha256=sha if browser_changed else None)
    sorted_keys=sorted(queue,key=lambda k:(queue[k]["browser_modified"],k not in open_items,queue[k]["tier"] or 4))
    q={k:queue[k] for k in sorted_keys}
    write(OUT/"queue.json",q)
    write(OUT/"deferred.json",deferred)
    write(OUT/"workload.json",dict(total=len(q),deferred=len(deferred),full=len(jobs),
        groups=Counter(deferred.values()),sources=Counter(row["source_file_group"] for row in q.values()),
        levels=Counter(row["tier"] for row in q.values()),pairs=sum(len(row["pairs"]) for row in q.values()),
        targets=sum(len(row["affected"])for row in q.values())))
    progress(q,total=len(q),skipped=len(deferred),stage="核对原墨与邻笔")
    return q


if __name__=="__main__":
    from draft_shapes4_plates import run
    q=build()
    run(queue=q,folder=OUT)
    print(read(OUT/"workload.json"))
    for k,v in q.items():
        print(k,v["tier"],",".join(map(str,v["affected"])),v["source_file_group"])
