"""Merge a complete geometry revision without overriding newer work.

The merged files remain drafts. Require new independent inspection, browser
rendering and comparison before any of the new versions can be counted.
"""
import argparse
import shutil
from pathlib import Path
from hashlib import sha256
from shapely.ops import unary_union
from bench.book.independent import read,save
from bench.book.current import Inventory
from engine.outlines import parse,shape


def signature(p):
    return sha256(p.read_bytes()).hexdigest()


def ink(g):
    return unary_union([shape(parse(s))for s in g["strokes"]])


def merge(original,path,dest):
    inventory=Inventory(Path.cwd())
    paths=inventory.candidates()
    record=dest/"records.json"
    log=read(record) if record.is_file() else {}
    proposals=read(original/"proposals.json")
    versions=[]
    for k,item in proposals.items():
        src=paths[k]
        key=k+".json"
        candidate=path/"glyphs"/key
        h=signature(src)
        if h==signature(candidate) and k in log:
            continue
        if h!=item["source_sha256"]:
            raise ValueError("版本已更新，请在新稿上重新计算 "+k)
        root=read(src)
        g=read(candidate)
        qa=read(path/"detail"/(k+"-qa.json"))
        if not (qa["verdict"]["glyph_sha256"]==signature(candidate)
                and g["char"]==k==root["char"]
                and len(g["strokes"])==len(root["strokes"])==len(g["medians"])):
            raise ValueError("结果签名、字或笔数不符 "+k)
        delta=ink(root).symmetric_difference(ink(g)).area*(100/1024)**2
        if delta>.2:
            raise ValueError(f"原字墨迹发生可见变化 {k} {delta}")
        changed=[i for i,(a,b,m,n) in enumerate(zip(root["strokes"],g["strokes"],root["medians"],g["medians"],strict=True),1)
                 if a!=b or m!=n]
        versions.append((k,dict(changed=True,changed_strokes=changed,source=str(src),
                         source_sha256=h,glyph_sha256=signature(candidate),
                         edits=item["events"],delta_px2=round(delta,7),previous=log.get(k))))
    for sub in ("glyphs","detail"):
        (dest/sub).mkdir(parents=True,exist_ok=True)
    for k,row in versions:
        for suffix in (".json","-check.json","-qa.json"):
            shutil.copyfile(path/"detail"/(k+suffix),dest/"detail"/(k+suffix))
        key=k+".json"
        tmp=dest/"glyphs"/(key+".tmp")
        shutil.copyfile(path/"glyphs"/key,tmp)
        tmp.replace(dest/"glyphs"/key)
        log[k]=row
    save(record,log)
    print("新增候选",len(versions),"合计",len(log),"待独立复验")


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("original",type=Path)
    cli.add_argument("path",type=Path)
    cli.add_argument("dest",type=Path)
    args=cli.parse_args()
    merge(args.original,args.path,args.dest)
