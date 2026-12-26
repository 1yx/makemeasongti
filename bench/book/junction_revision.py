"""Apply the ordinary junction repair pass to a signed list of revisions.

Only the character inventory and the parent version are used to select a
batch. Junction detection has no access to labels from the final checker.
A newly serialized file is a candidate. All evidence has to be rebuilt.
"""
import argparse
from collections import Counter
from copy import deepcopy
from hashlib import sha256
from pathlib import Path

from shapely.geometry import LineString
from shapely.ops import unary_union

from bench.book.artifacts import file_key
from bench.book.current import Inventory
from bench.book.independent import read,save
from bench.book.review_branch import rebuild as restore_branches
from bench.book.review_inneredge import rebuild as restore_edges
from bench.book.bridge_flanks import rebuild as restore_crossings

from engine.outlines import shape,parse

REVISIONS = {"inner": restore_edges, "crossings": restore_crossings, "branches": restore_branches}


def revision(g,raw,rebuild=restore_edges):
    edited,events=rebuild(deepcopy(g),raw)
    if not events or edited==g:
        return
    if (edited.get("char")!=g.get("char")
            or len(edited["medians"])!=len(g["strokes"])
            or len(edited["strokes"])!=len(g["strokes"])):
        raise ValueError("改稿字段异常")
    again,follow=rebuild(deepcopy(edited),raw)
    if again!=edited or follow:
        raise ValueError("二次运行不稳定")
    renamed=deepcopy(g)
    renamed["char"]=""
    twin,_=rebuild(renamed,raw)
    if twin["strokes"]!=edited["strokes"] or twin["medians"]!=edited["medians"]:
        raise ValueError("改稿依赖字头")
    left=[shape(parse(s))for s in g["strokes"]]
    right=[shape(parse(s))for s in edited["strokes"]]
    ink=shape(parse(raw))
    if any(p.is_empty or not p.is_valid for p in right):
        raise ValueError("候选含无效区域")
    for m,r in zip(edited["medians"],right):
        line=LineString(m)
        if not line.is_simple or line.length<=0 or line.difference(r.buffer(2)).length>12:
            raise ValueError("中线异常")
    changed=[i for i,(s,t,m,n)in enumerate(zip(g["strokes"],edited["strokes"],
                                             g["medians"],edited["medians"]),1)
                if s!=t or m!=n]
    area=[(unary_union(parts)^ink).area*(100/1024)**2 for parts in (left,right)]
    if area[1]>area[0]+.001:
        raise ValueError("原墨合成变差")
    return edited,dict(changed_strokes=changed,operations=[e["kind"]for e in events],
                       ink_difference_px2=area)


def run(base,queue,dest,method="inner"):
    rebuild = REVISIONS[method]
    base=Path(base).resolve()
    inv=Inventory(base)
    paths=inv.candidates()
    if inv.conflicts:
        raise ValueError("成稿有版本冲突")
    folder=base/dest
    if folder.exists() or folder.parent!=base:
        raise ValueError("请使用新的修订号")
    edits={}
    for k,h in queue.items():
        if sha256(paths[k].read_bytes()).hexdigest()!=h:
            raise ValueError("批次中有父稿变化")
        g=read(paths[k])
        raw=read(base/"data"/"font-inputs"/f"{ord(k):x}.json")["path"]
        if result:=revision(g,raw,rebuild):
            edits[k]=(result,h)
    glyphs=folder/"glyphs"
    glyphs.mkdir(parents=True)
    records={}
    summary=Counter()
    for k,((child,info),h)in edits.items():
        f=glyphs/(file_key(k)+".json")
        save(f,child)
        if read(f)!=child:
            raise ValueError("子稿写入后不一致")
        records[k]=dict(changed=True,source_sha256=h,glyph_sha256=sha256(f.read_bytes()).hexdigest(),
                        **info)
        summary.update(info["operations"])
    save(folder/"queue.json",queue)
    save(folder/"records.json",records)
    print("批次",len(queue),"成稿修订",len(records),"操作",summary)


if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("base",type=Path)
    cli.add_argument("queue",type=Path)
    cli.add_argument("dest")
    cli.add_argument("--method",choices=sorted(REVISIONS),default="inner")
    opt=cli.parse_args()
    run(opt.base,read(opt.queue),opt.dest,opt.method)
