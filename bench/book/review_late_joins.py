"""Replay the prior two geometric routines on the full-table review queue."""
import argparse
from pathlib import Path
from bench.book.review_full_check import ROOT,TARGET,read,write,sha,branches,heads
from bench.book.review_branches import initialize,run,save,sources

EDIT=Path(__file__).with_name("review_late_edits.json")
NOTES=Path(__file__).with_name("review_late_notes.json")


def rebuild(g,raw):
    h,events=branches(g,raw)
    after,more=heads(h,raw)
    return after,events+more


def status(queue,keys,done=0,changed=0,mode="working"):
    save(ROOT/"agents/review.json",dict(stage="逐笔复核",task="全表复查后修订与复测",upstream="同版原字与笔画",
         total=len(queue),released=len(queue),done=done,changed=changed,phase="verify",
         status=mode,prior_extra=1576,keys=keys[:8]))


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--prepare",action="store_true")
    parser.add_argument("--report",action="store_true")
    args=parser.parse_args()
    if args.prepare:
        opportunities=read(TARGET/"opportunity-list.json")
        paths=sources()
        for k,v in opportunities.items():
            if sha(paths[k].read_bytes())!=v["glyph_sha256"]:
                raise ValueError(k+" 底稿需要刷新")
        queue=initialize(opportunities,implementation=rebuild,target=TARGET,tracker=status,paths=paths)
    if args.prepare or args.report:
        q=read(TARGET/"queue.json")
        run(q,args.prepare,args.prepare,args.report,implementation=rebuild,target=TARGET,
            edits=EDIT,notes=NOTES,tracker=status)
