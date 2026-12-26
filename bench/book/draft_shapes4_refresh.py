"""Rebase the inspection on deposited versions without altering any parent."""
from draft_shapes4 import BOOK,ROOT,OUT,read,write,digest,file_key,latest
from draft_shapes4_plates import run
from draft_shapes4_scan import scan,sheet
from draft_shapes4_exchange import generate as exchange
from draft_shapes4_tips import generate as tips


def current_subset():
    q=read(OUT/"queue.json")
    active=latest(q)
    updates={}
    for k,row in q.items():
        if k not in active:
            continue
        p=active[k].resolve()
        if "repairs" in p.parts or not p.is_relative_to(ROOT):continue
        sha=digest(p.read_bytes())
        if sha==row["source_glyph_sha256"]:continue
        post=BOOK/f"postflight/records/{file_key(k)}.json"
        audit=read(post)if post.is_file()else{}
        if audit.get("sha256")==sha and audit.get("unchanged") is False:continue
        updates[k]=dict(row,file=str(p.relative_to(ROOT)),source_glyph_sha256=sha,
            source_file_group=p.parents[1].name)
    return updates


def revised(g,names):
    yield from exchange(g,names)
    yield from tips(g,names)


if __name__=="__main__":
    updates=current_subset()
    write(OUT/"refresh.json",updates)
    f=read(OUT/"focus-updated.json")
    run(updates,"new","refreshed.json",f)
    scan("new",revised,queue=updates)
    sheet("new","compare","compare",queue=updates)
    print("updated","".join(updates))
    print("proposed","".join(read(OUT/"new.json")))
