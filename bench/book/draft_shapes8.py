"""Bind the current outline and raw external references for an order/direction review."""
from collections import Counter
from draft_shapes6 import BOOK,ROOT,latest,read,write,file_key,digest,load_source,external
from draft_shapes6_panels import render,ref
from draft_shapes6_measure import observe
from draft_ownership_publish import delta,sha
import cv2


OUT=BOOK/"shapes8"


def prepare():
    serial=read(OUT/"worklist.json")
    current=latest(serial)
    official=read(BOOK/"input.json")
    author=read(BOOK/"order-reference.json")
    ann=read(BOOK/"annex-c.json")
    kage=read(BOOK/"external/kage/segments.json")
    catalog=read(BOOK/"data/catalog.json")["characters"]
    examples=external({k:{}for k in current})
    red={}
    for f in sorted((BOOK/"visible-standard").glob("*.json")):
        for k,d in read(f).items():
            if k in current:red[k]=(d,str(f.relative_to(BOOK)))
    q={}
    stats={}
    defer={}
    for k in serial:
        if k not in current:
            defer[k]="本版由主流程复核"
            continue
        p=current[k]
        if "repairs"in p.parts or not p.is_relative_to(ROOT):
            defer[k]="不在本批范围"
            continue
        src=sha(p)
        font=BOOK/f"data/font-inputs/{ord(k):x}.json"
        post=BOOK/f"postflight/records/{file_key(k)}.json"
        browser=read(post)if post.is_file()else {}
        touched=browser.get("sha256")==src and browser.get("unchanged")is False
        if touched and not browser.get("complete"):
            defer[k]="浏览器改稿尚未完成"
            continue
        g=read(p)
        assert g["char"]==k
        gf=official[k].get("official")
        index=author["codes"].get(k)
        z=catalog[k]
        seq=[t[0] for t in z["sequence"]]
        code=gf or index or z["code"]
        gf_row,page=red.get(k,(None,None))
        addon=ann["rows"].get(k)
        sample=kage["rows"].get(k,dict(key=None,segments=[]))
        f=OUT/f"input/{file_key(k)}.json"
        write(f,dict(char=k,official=gf_row,annex=addon,kage=sample,examples=examples[k]))
        entry=dict(file=str(p.relative_to(ROOT)),source_file_group=p.parents[1].name,
             source_glyph_sha256=src,source_font_sha256=sha(font),external_sha256=sha(f),
             count=len(g["strokes"]),medians=len(g["medians"]),sequence=seq,
             reference=code,catalog_code=z["code"],off_index=index,official=gf,
             red_page=page,red=len(gf_row["marks"])if gf_row else None,
             annex=addon["code"]if addon else None,external={name:len(v["medians"])for name,v in examples[k].items()},
             segments=len(sample["segments"]),browser_modified=touched,tier=z["tier"])
        q[k]=entry
        stats[k]=observe(g,seq,sample["segments"])
        stats[k].update(display_delta=delta(read(font)["path"],g["strokes"]),source_sha256=src)
        print(k,entry["source_file_group"],entry["count"],entry["red"],entry["reference"],
              entry["annex"],entry["external"],"".join(seq))
    write(OUT/"queue.json",q)
    write(OUT/"deferred.json",defer)
    write(OUT/"geometry.json",stats)
    inputs=["external/kage/segments.json","annex-c.json","order-reference.json","input.json","visible-standard.json"]
    write(OUT/"provenance.json",dict(files={v:sha(BOOK/v)for v in inputs},kage_archive=kage["archive"],
          kage_url=kage["url"],order_url=author["url"],order_version=author["blob"],annex_sha256=ann["pdf_sha256"]))
    print("routed",len(q),"deferred",len(defer))
    return q


def pictures(q):
    cv2.setNumThreads(1)
    (OUT/"plates").mkdir(exist_ok=True,parents=True)
    groups={}
    for i in range(0,len(q),3):
        batch=list(q)[i:i+3]
        name=f"witness{i//3+1}"
        groups[name]=batch
        render(batch,q,name,True,root=OUT)
    write(OUT/"plates/witness.json",groups)


if __name__=="__main__":
    pictures(prepare())
