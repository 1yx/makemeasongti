"""Retain the exact reference version associated with each order / direction alert."""
import os
os.environ["SONGTI_ORDER_QUAD"]="1"
from argparse import ArgumentParser
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path

from order_roll import BOOK, ROOT, FINAL, ORDER, digest, read, save
from order_cross import snapshot


def inventory():
    files, alerts, categories = {}, {}, defaultdict(list)
    for k,src in read(BOOK/"manifest.json").items():
        p=BOOK/f"quad/{k}.json"
        if not p.exists():
            raise FileNotFoundError(p)
        q=read(p)
        issues=[e for e in q["issues"] if e["axis"] in ("order","direction")]
        if not q["reference"] or not issues:
            continue
        m=q["measurement"]
        focus="方向" if any(e["axis"]=="direction"for e in issues) else "笔位" if m["strokes"]==m["ref_count"] else "笔数"
        source=Path(src)
        for folder in ("order4","review6"):
            newer=BOOK/f"{folder}/glyphs/{k}.json"
            if newer.is_file():
                source=newer
        stamp=digest(source)
        files[k]=source
        alerts[k]=dict(focus=focus,reference=q["reference"],reference_sha256=q["reference_sha256"],
                       count=m["ref_count"],quad_sha256=q["sha256"],source_sha256=stamp,
                       quad_file_sha256=digest(p),source=str(source),manifest=src,issues=issues)
        categories[focus].append(k)
    ordered=[k for c in ("方向","笔位","笔数") for k in categories[c]]
    print(len(files),{k:len(z)for k,z in categories.items()},Counter(row["reference"] for row in alerts.values()),flush=True)
    return {k:files[k]for k in ordered}, alerts


def references(alerts):
    pending=set(alerts)
    refs={}
    for name in sorted(set(z["reference"] for z in alerts.values())):
        path=BOOK/("vendor/makemeahanzi/graphics.txt" if name=="Make Me a Hanzi" else f"external/graphics{name.split('/')[-1]}.txt")
        with path.open("rb") as f:
            for raw in f:
                row=json.loads(raw)
                k=row["character"]
                if k not in pending or alerts[k]["reference"]!=name:
                    continue
                stamp=sha256(raw.strip()).hexdigest()
                if stamp!=alerts[k]["reference_sha256"]:
                    continue
                lines=row["medians"]
                if len(lines)!=alerts[k]["count"]:
                    raise ValueError("楷体笔数有变 "+k)
                refs[k]=dict(source=name,medians=lines,sha256=stamp,file=str(path))
                pending.remove(k)
    if pending:
        raise ValueError("找不到同版楷样 "+"".join(sorted(pending)))
    save(FINAL/"references.json",refs)


def pulse(groups, checked, keys, state):
    prior=sum(len(read(BOOK/d/"records.json")) for d in ("order3","order4"))
    serial="".join(groups)
    ledger=ROOT/"records.json"
    recorded=len(read(ledger)) if ledger.exists() else 0
    done=max(checked,recorded)
    changed=len(read(ROOT/"changes.json"))
    if done>len(serial) or state=="done" and done!=len(serial):
        raise ValueError("完成数量不符")
    info=dict(stage="逐笔复核",task="楷体笔序与方向分歧复核",upstream="四象限对照及修订后成稿",
              prior_extra=prior,phase="verify",released=len(serial),total=len(serial),done=done,
              changed=changed,status=state,keys=keys[:8] or serial[done:done+8])
    save(BOOK/"agents/order.json",info)
    print(info,flush=True)


def main():
    ap=ArgumentParser(description=__doc__)
    ap.add_argument("keys",nargs="?",default="")
    ap.add_argument("--snapshot",action="store_true")
    ap.add_argument("--size",type=int,default=20)
    ap.add_argument("--checked",type=int,default=0)
    ap.add_argument("--status",choices=("working","done","waiting"),default="working")
    opts=ap.parse_args()
    if opts.snapshot:
        sources,alerts=inventory()
        groups=snapshot(sources,opts.size)
        save(FINAL/"alerts.json",alerts)
        pulse(groups,opts.checked,opts.keys,opts.status)
        references(alerts)
    else:
        pulse(read(ORDER),opts.checked,opts.keys,opts.status)


if __name__=="__main__":
    main()
