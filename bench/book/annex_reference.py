"""Join two independently read, printed GB/T identifiers with the CSV.

This is reference material, not a correction list. A mismatch is reported
for investigation. The recorded stroke code is never overwritten.
"""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path


def read(p):
    return json.loads(p.read_bytes())


def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def join(book,scan,source):
    records=read(scan)
    table=read(book/"input.json")
    source_codes=read(book/"order-reference.json")["codes"]
    if [r["serial"] for r in records]!=list(range(1,27534)):
        raise ValueError("扫描表序号不连续")
    seen=set()
    by_char={}
    for row in records:
        if row["seq"]!=str(row["serial"]):
            raise ValueError("扫描序号与版面行序不一致")
        ident=row["match"]
        if not ident or not ident["confident"]:
            continue
        k=ident["dual"]
        if k in seen:
            raise ValueError("重复码位 "+k)
        seen.add(k)
        if k not in table:
            continue
        if (ord(k)!=int(ident["u"],16) or k.encode("gb18030").hex().upper()!=ident["g"] or
            len(row["code"])!=int(row["ct"]) or set(row["code"])-set("12345")):
            raise ValueError("标识、笔数或码值不一致 "+k)
        code=table[k]["official"] or source_codes[k]
        by_char[k]=dict(serial=row["serial"],page=row["page"],column=row["side"]+1,
                        y=row["y"],unicode=ident["u"],gb=ident["g"],
                        code=row["code"],quality=row["quality"],agrees=code==row["code"])
    out=dict(source=str(source),pdf_sha256=digest(source),recognition_sha256=digest(scan),
             extracted=len(records),dual=len(seen),rows={k:by_char[k] for k in table if k in by_char})
    goal=book/"annex-c.json"
    tmp=goal.with_suffix(".pending")
    tmp.write_text(json.dumps(out,ensure_ascii=False,separators=(",",":")))
    tmp.replace(goal)
    print("已核查",len(by_char),Counter(("规范表内" if table[k]["official"] else "规范表外",
        "吻合" if r["agrees"] else "异文") for k,r in by_char.items()))


if __name__=="__main__":
    ap=argparse.ArgumentParser()
    ap.add_argument("--book",type=Path,default=Path("build/book_11062"))
    ap.add_argument("--scan",type=Path,default=Path("build/reading/codes-full.json"))
    ap.add_argument("--source",type=Path,default=Path("../../vendor/standards/gbt-25741-2010-annex-c.pdf"))
    args=ap.parse_args()
    join(args.book,args.scan,args.source)
