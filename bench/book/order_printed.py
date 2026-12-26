"""Collect merged, reference-free GF glyphs and preserve their source identities."""
import os
os.environ["SONGTI_ORDER_PRINT"]="1"
from argparse import ArgumentParser
from pathlib import Path
from order_roll import BOOK, ROOT, FINAL, ORDER, digest, read, save
from order_cross import snapshot


def candidates():
    all_rows=read(BOOK/"input.json")
    unpaired=read(BOOK/"external/kage/unpaired.json")
    wanted={k for items in unpaired.values()for k in items if all_rows[k]["official"]}
    inventory=read(BOOK/"manifest.json")
    sources={}
    for k,src in inventory.items():
        if k in wanted:
            p=Path(src)
            for folder in ("order3","order4","order5","review6","review7","review8"):
                newer=BOOK/folder/f"glyphs/{k}.json"
                if newer.exists() and digest(p)!=digest(newer):
                    raise ValueError("候选清单尚未汇合 "+k)
            sources[k]=p
    if set(sources)!=wanted:
        raise ValueError("清单缺字")
    return sources


def progress(groups,keys,checked,status):
    prior=sum(len(read(BOOK/f"{folder}/records.json"))for folder in ("order3","order4","order5"))
    serial="".join(groups)
    records=ROOT/"records.json"
    published=len(read(records)) if records.exists() else 0
    done=max(published,checked)
    if done>len(serial) or (status=="done" and published!=len(serial)):
        raise ValueError("进度与落盘数据不同")
    row=dict(stage="逐笔复核",task="无外部轨迹字的规范逐笔图复核",upstream="当前汇合成稿与 GF 0023 原页红墨",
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
