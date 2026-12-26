"""Freeze untouched drawings and external witnesses for count mismatches.

Regional probe labels and alerts route work only. All drawing evidence is
read from full deposited glyphs, their original ink, GF pages or raw external
data. Do not call the shared KAGE interpretation or final comparison.
"""
from pathlib import Path
from collections import Counter
from draft_shapes5 import BOOK,ROOT,read,write,digest,file_key,latest
from draft_shapes_plates import load_source
from order_witness import external

OUT=BOOK/"shapes6"


def card(keys,total,done=0,changed=0,skipped=0,stage="逐笔核参考",status="working"):
    write(BOOK/"agents/drafts.json",dict(stage=stage,task="区域字形笔数复查",
        upstream="外部字形与落盘稿",released=total,prior_extra=1196,phase="verify",done=done,
        total=total,changed=changed,skipped=skipped,status=status,keys="".join(keys)[:8]))


def prepare():
    probe=BOOK/"external/kage/regional-probe.json"
    p=read(probe)
    jobs=read(BOOK/"remaining-independent-03.json")
    targets={k:n for k,n in jobs.items() if p["labels"].get(k)=="参考笔数不同"}
    refs=latest(targets)
    table=read(BOOK/"data/catalog.json")["characters"]
    official=read(BOOK/"input.json")
    author=read(BOOK/"order-reference.json")
    ann=read(BOOK/"annex-c.json")
    raw=read(BOOK/"external/kage/segments.json")
    defer={}
    q={}
    pages={}
    for f in sorted((BOOK/"visible-standard").glob("*.json")):
        for k,v in read(f).items():
            if k in refs:pages[k]=(v,str(f.relative_to(BOOK)))
    for k,t in targets.items():
        if k not in refs:
            defer[k]="上游版本或主流程复核"
            continue
        src=refs[k].resolve()
        if "repairs" in src.parts or not src.is_relative_to(ROOT):
            defer[k]="主流程复核"
            continue
        stamp=digest(src.read_bytes())
        pfile=BOOK/f"postflight/records/{file_key(k)}.json"
        rec=read(pfile) if pfile.is_file() else {}
        if rec.get("sha256")==stamp and rec.get("unchanged") is False:
            defer[k]="浏览器改稿，交主流程"
            continue
        gf=official[k].get("official")
        order=author["codes"].get(k)
        gf_row,page=pages.get(k,(None,None))
        attrs=table[k]
        primary=gf or order or attrs["code"]
        route=sorted({int(n) for s in t["proof"] for n in s.get("strokes",[])if str(n).isdigit()})
        labels=[s[0]for s in attrs["sequence"]]
        g=read(src)
        assert g["char"]==k
        n=len(g["strokes"])
        raw_row=raw["rows"].get(k)
        ref_row=p["rows"][k]
        q[k]=dict(file=str(src.relative_to(ROOT)),source_file_group=src.parents[1].name,
            source_glyph_sha256=stamp,source_font_sha256=digest((BOOK/f"data/font-inputs/{ord(k):x}.json").read_bytes()),
            tier=attrs["tier"],count=n,medians=len(g["medians"]),reference=primary,official=gf,source_code=order,
            catalog_code=attrs["code"],sequence=labels,segments=len(raw_row["segments"]) if raw_row else None,
            kage_count=ref_row.get("count"),kage_trial=ref_row.get("raw"),kage_source=raw_row.get("key") if raw_row else None,
            red=len(gf_row["marks"]) if gf_row else None,red_page=page,annex=k in ann["rows"],
            affected=route,pairs=[[n] for n in route],browser_modified=False)
    q={k:q[k]for k in sorted(q,key=lambda k:(bool(q[k]["tier"]!=1),q[k]["tier"]or 4,q[k]["count"]))}
    write(OUT/"deferred.json",defer)
    write(OUT/"queue.json",q)
    card(q,len(q),skipped=len(defer),stage="收集外部笔顺")
    external_rows=external({k:{} for k in q})
    for k,row in q.items():
        gf_row,page=pages.get(k,(None,None))
        f=OUT/f"input/{file_key(k)}.json"
        examples=external_rows[k]
        write(f,dict(char=k,examples=examples,official=gf_row,
                annex=ann["rows"].get(k),kage=raw["rows"].get(k)))
        row["external_sha256"]=digest(f.read_bytes())
        row["external"]={a:len(z["medians"])for a,z in examples.items()}
    write(OUT/"queue.json",q)
    inputs=["external/kage/segments.json","external/kage/regional-probe.json","remaining-independent-03.json",
            "annex-c.json","order-reference.json","input.json","visible-standard.json"]
    write(OUT/"provenance.json",dict(files={t:digest((BOOK/t).read_bytes())for t in inputs},
            kage_archive=raw["archive"],kage_url=raw["url"],order_url=author["url"],order_version=author["blob"],
            official=read(BOOK/"visible-standard.json"),annex_sha256=ann["pdf_sha256"]))
    stats=dict(count=len(q),all=len(targets),deferred=Counter(defer.values()),tiers=Counter(x["tier"]for x in q.values()),
               source_count_disagree="".join(k for k,z in q.items()if len(z["reference"])!=z["count"]),
               official=sum(bool(z["official"])for z in q.values()),red=sum(bool(z["red"])for z in q.values()),
               annex=sum(z["annex"]for z in q.values()),kage_vs_current=Counter(z["kage_count"]-z["count"] for z in q.values()),
               examples=Counter(a for z in q.values()for a in z["external"]),no_examples=sum(not z["external"]for z in q.values()))
    write(OUT/"groups.json",stats)
    card(q,len(q),skipped=len(defer),stage="准备逐笔原墨对照")
    print(stats)
    print("".join(q))
    print("no source","".join(k for k,z in q.items()if not z["external"]and not z["red"]))


if __name__=="__main__":
    prepare()
