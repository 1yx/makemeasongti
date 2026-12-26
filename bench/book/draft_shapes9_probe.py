"""Probe external rows for a new worklist without assigning or altering strokes."""
from draft_shapes9 import OUT,BOOK,KAGE,read,write,standard,identifiers,read_examples,kage_groups,leaves
import unicodedata


def probe():
    ids=identifiers()
    codes=read(BOOK/"order-reference.json")["codes"]
    gf=standard()
    ann=read(BOOK/"annex-c.json")["rows"]
    keys=read(OUT/"worklist.json")
    needed=set(keys)
    for k in keys:
        needed.add(unicodedata.normalize("NFD",k))
        if k in ids:
            try:needed.update(t["key"]for t in leaves(ids[k]["ids"]))
            except (IndexError,ValueError):pass
    examples=read_examples(needed)
    segments=read(KAGE/"segments.json")["rows"]
    source=read(KAGE/"subset.json")["source"]
    rows={}
    for k in sorted(needed):
        item=segments.get(k)
        groups=kage_groups(item["key"],source)if item else []
        meta=dict(ids=ids.get(k),code=codes.get(k),gf=gf.get(k),annex=ann.get(k),
                  examples={t:len(z["medians"])for t,z in examples[k].items()},
                  groups=groups,primitives=len(item["segments"])if item else 0)
        rows[k]=meta
        if k in keys:
            print(k,meta["code"],(meta["ids"]or {}).get("ids"),meta["examples"],
                  [(g["key"],g["first"],g["last"])for g in groups])
    write(OUT/"probe.json",rows)


if __name__=="__main__":
    probe()
