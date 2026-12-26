"""Review glyphs outside GF 0023 with unresolved whole-glyph external traces."""
import os
os.environ["SONGTI_ORDER_OTHER"]="1"
from argparse import ArgumentParser
from pathlib import Path
from order_roll import BOOK, ROOT, FINAL, ORDER, digest, read, save
from order_cross import snapshot


def candidates():
    all_rows=read(BOOK/"input.json")
    unpaired=read(BOOK/"external/kage/unpaired.json")
    keys=[k for items in unpaired.values()for k in items if not all_rows[k]["official"]]
    if len(keys)!=len(set(keys)):
        raise ValueError("上游问题表跨组重复")
    inventory=read(BOOK/"manifest.json")
    sources={}
    for k in keys:
        p=Path(inventory[k])
        # Include an outstanding candidate only if it is derived from this exact version.
        for folder in ("order3","order4","order5","review7","review8"):
            newer=BOOK/folder/f"glyphs/{k}.json"
            if newer.exists() and digest(newer)!=digest(p):
                ledger=read(BOOK/folder/"records.json")
                if ledger[k].get("source_sha256")==digest(p) and ledger[k].get("draft_sha256")==digest(newer):
                    p=newer
        sources[k]=p
    return sources


def progress(groups,keys,checked,status):
    prior=sum(len(read(BOOK/f"{folder}/records.json"))for folder in ("order3","order4","order5","order6"))
    serial="".join(groups)
    records=ROOT/"records.json"
    published=len(read(records)) if records.exists() else 0
    done=max(published,checked)
    if done>len(serial) or (status=="done" and published!=len(serial)):
        raise ValueError("进度与落盘数据不同")
    row=dict(stage="逐笔复核",task="规范表外字跨字形复查",upstream="现稿、附录 C、原墨和其他字体实样",
             prior_extra=prior,phase="verify",released=len(serial),total=len(serial),done=done,
             changed=len(read(ROOT/"changes.json")),status=status,keys=keys[:8] or serial[done:done+8])
    save(BOOK/"agents/order.json",row)
    print(row,flush=True)


if __name__=="__main__":
    ap=ArgumentParser(description=__doc__)
    ap.add_argument("keys",nargs="?",default="")
    ap.add_argument("--snapshot",action="store_true")
    ap.add_argument("--size",type=int,default=24)
    ap.add_argument("--checked",type=int,default=0)
    ap.add_argument("--status",choices=("working","done","waiting"),default="working")
    opt=ap.parse_args()
    groups=snapshot(candidates(),opt.size) if opt.snapshot else read(ORDER)
    progress(groups,opt.keys,opt.checked,opt.status)
