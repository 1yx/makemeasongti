"""Freeze the G-source references needed by the second KAGE reading.

Only GlyphWiki primitives and regional annotations in BabelStone IDS are
used at this step. We do not read any generated strokes, selection reports
or evaluated characters when building the external reference set.
"""
from hashlib import sha256
from pathlib import Path
import re
from bench.book.independent import read,save
from bench.book.kage import records,components,digest


def regional(name):
    key=re.fullmatch(r"(u[0-9a-f]{4,6})(?:-([a-z]*)([0-9]{0,2}))?(?:@[0-9]+)?",name)
    if key and key[2]!="g":
        return key[1]+"-g"+(key[3] or "")


def ids_text(p):
    result={}
    for line in p.read_text(encoding="utf-8-sig").splitlines():
        if not line.startswith("U+"):
            continue
        items=line.split("\t")
        for record in items[2:]:
            m=re.match(r"\^([^$]+)\$\(([^)]+)\)",record)
            if m and "G" in m[2]:
                result[items[1]]=m[1]
                break
    return result


def build(root):
    base=read(root/"subset.json")
    file=root/"dump_newest_only.txt"
    full=root/"dump_all_versions.txt"
    src=dict(records(file))
    src.update(base["source"])
    stock=base["source"].copy()
    possible={name:regional(name) for name in stock if regional(name) in src}
    pending=set(possible.values())
    absent=set()
    while pending:
        past=set()
        while pending:
            name=pending.pop()
            if name in stock or name in absent:
                continue
            if name not in src:
                if "@" in name:
                    past.add(name)
                else:
                    absent.add(name)
                continue
            value=src[name]
            stock[name]=value
            pending.update(components(value))
            alt=regional(name)
            if alt in src:
                possible[name]=alt
                pending.add(alt)
        if past:
            print("读取历史版",len(past),flush=True)
            old=dict(records(full,past))
            absent.update(past-old.keys())
            src.update(old)
            pending.update(old)
    ids_file=root/"IDS.TXT"
    ids=ids_text(ids_file)
    chars={chr(int(k[0][1:],16)) for name in stock
           if (k:=re.match(r"u[0-9a-f]{4,6}",name)) and int(k[0][1:],16)<=0x10ffff}
    keep={k:ids[k] for k in sorted(chars|set(base["targets"])) if k in ids}
    save(root/"regional.json",dict(archive=base["archive"],glyph_subset=digest(root/"subset.json"),
        interpreter=sha256(Path(__file__).read_bytes()).hexdigest(),
        ids_source="https://www.babelstone.co.uk/CJK/IDS.TXT",ids_digest=digest(ids_file),
        regional=keep,targets=base["targets"],missing=sorted(absent),
        variants=dict(sorted(possible.items())),source=dict(sorted(stock.items()))))
    print(len(stock),len(keep),len(possible),len(absent))


if __name__=="__main__":
    build(Path("external/kage"))
