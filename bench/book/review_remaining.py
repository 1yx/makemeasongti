"""Produce and compare subsequent isolated local-geometry proposals."""
import argparse
from pathlib import Path
from math import dist
from bench.book.review_ragged import ROOT,read,write,sha,allowed
from bench.book.review_more_joins import rebuild
from bench.book.review_branches import initialize,run,save,sources
from bench.book import review_turn_boards as boards


TARGET=ROOT/"review19"
EDIT=Path(__file__).with_name("review_more_edits.json")
NOTES=Path(__file__).with_name("review_more_notes.json")


def status(q,keys,done=0,changed=0,mode="working"):
    save(ROOT/"agents/review.json",dict(stage="逐笔复核",task="笔头原弧及细片复测",upstream="原墨与落盘笔画",
        total=len(q),released=len(q),done=done,changed=changed,status=mode,
        phase="verify",prior_extra=1538,keys=keys[:8]))


def illustrate(records,tag):
    boards.PLATES=TARGET/"plates"
    preview=TARGET/"preview"
    preview.mkdir(exist_ok=True)
    db={}
    rows=[]
    for k,t in records.items():
        path=Path(t["source"])
        assert allowed(path)and sha(path.read_bytes())==t["source_sha256"]
        g=read(path)
        h,events=rebuild(g,read(ROOT/f"data/font-inputs/{ord(k):x}.json")["path"])
        db[k]={"path":str(path),"glyph_sha256":t["source_sha256"]}
        pt=preview/(k+".json")
        write(pt,h)
        db[k+" "]={"path":str(pt),"glyph_sha256":sha(pt.read_bytes())}
        a,b,c,d=t["contacts"][0]["contacts"]
        i,j=t["contacts"][0]["strokes"]
        for name,n,legend in ((k,i,"原"),(k+" ",i,"上"),(k+" ",j,"下")):
            rows.append((name,dict(stroke=n,position=c,kind=legend,extent_px=dist(c,d)/10.24)))
    # Use distinct input tables for the source and the two new strokes.
    for name,sel in (("source",[0]),("candidate",[1,2])):
        tmp={k.strip():v for k,v in db.items()if k.endswith(" ")==(name=="candidate")}
        boards.render(tag+"-"+name,[(k.strip(),t)for i,(k,t)in enumerate(rows)if i%3 in sel],tmp)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--illustrate",action="store_true")
    parser.add_argument("--prepare",action="store_true")
    parser.add_argument("--report",action="store_true")
    args=parser.parse_args()
    if args.illustrate:
        illustrate(read(TARGET/"shoulders.json"),"shoulders")
    if args.prepare:
        keys=dict.fromkeys([*read(TARGET/"shoulders.json"),*read(TARGET/"additional.json")])
        q=initialize(keys,implementation=rebuild,target=TARGET,tracker=status)
    if args.prepare or args.report:
        q=read(TARGET/"queue.json")
        run(q,args.prepare,args.prepare,args.report,implementation=rebuild,target=TARGET,edits=EDIT,notes=NOTES,tracker=status)
