"""Record the source and progress of independent stroke-order checks.

Only upstream glyphs are inputs. No prior decisions or edit logs are loaded.
"""
from argparse import ArgumentParser
import os

os.environ["SONGTI_ORDER_CROSS"]="1"
from order_roll import BOOK, FINAL, ROOT, ORDER, digest, read, save


def inventory():
    sources={}
    for folder in ("review4","repairs"):
        for path in sorted((BOOK/folder/"glyphs").glob("*.json")):
            if path.stem in sources:
                raise ValueError("上游有多份同字稿 "+path.stem)
            sources[path.stem]=path
    return sources


def snapshot(sources, size):
    (FINAL/"glyphs").mkdir(parents=True,exist_ok=True)
    parts=read(ORDER) if ORDER.exists() else []
    seen=set("".join(parts))
    if not seen.issubset(sources):
        raise ValueError("上游缺字")
    fresh=[]
    for k,p in sources.items():
        stamp=FINAL/"versions"/(k+".json")
        target=FINAL/"glyphs"/(k+".json")
        fingerprint=digest(p)
        if k in seen:
            if fingerprint!=read(stamp)["sha256"] or fingerprint!=digest(target):
                raise ValueError("上游原稿发生变化 "+k)
            continue
        data=read(p)
        if data["char"]!=k or len(data["strokes"])!=len(data["medians"]):
            raise ValueError("上游元数据不一致 "+k)
        target.write_bytes(p.read_bytes())
        if digest(target)!=fingerprint:
            raise ValueError("上游拷贝期间发生变化 "+k)
        save(stamp,dict(source=str(p),sha256=fingerprint))
        fresh.append(k)
    parts.extend("".join(fresh[i:i+size]) for i in range(0,len(fresh),size))
    save(ORDER,parts)
    for name in ("changes","notes"):
        p=ROOT/(name+".json")
        if not p.exists():
            save(p,{})
    return parts


def progress(sources, groups, checked, keys, state):
    released=len(sources)
    ledger=ROOT/"records.json"
    count=max(checked, len(read(ledger)) if ledger.exists() else 0)
    changes=read(ROOT/"changes.json")
    if count>released or state=="done" and count!=released:
        raise ValueError("进度与已交字数不符")
    if not keys and state=="working":
        keys="".join(groups)[count:count+8]
    details=dict(stage="逐笔复核",task="疑难字笔顺交叉复核",upstream="轮廓与中线修订",
                 released=released,prior_extra=len(read(BOOK/"order3/records.json")),phase="verify",
                 priority="先复核 review4 的 "+str(sum(p.parent.parent.name=="review4" for p in sources.values()))+" 字",
                 total=len("".join(groups)),done=count,changed=len(changes),status=state,keys=keys[:8])
    save(BOOK/"agents/order.json",details)
    print(details,flush=True)


if __name__=="__main__":
    parser=ArgumentParser(description=__doc__)
    parser.add_argument("keys",nargs="?",default="")
    parser.add_argument("--snapshot",action="store_true")
    parser.add_argument("--size",type=int,default=100)
    parser.add_argument("--checked",type=int,default=0)
    parser.add_argument("--status",choices=("working","waiting","done"),default="working")
    opts=parser.parse_args()
    sources=inventory()
    groups=snapshot(sources,opts.size) if opts.snapshot else read(ORDER)
    progress(sources,groups,opts.checked,opts.keys,opts.status)
