"""Describe observations on the saved solid review batch. Does not accept a glyph."""
import argparse
from collections import Counter
import json
from bench.book.review_evidence import ROOT, sha, read
from bench.book.review_solid import TARGET, EDITS, NOTES, ready
from bench.book.review_local import describe_local


def reference(k,page,row,e):
    n=len(e["checks"])
    if page:
        if page["code"]!=row["code"]:
            raise ValueError(k+" 规范图编码和目录不一致")
        text=f"GF 0023—2020 第{page['page']}页第{page['row']}号的笔顺码为{page['code']}。"
    else:
        text=f"目录笔顺码为{row['code']}，不在8105字规范表内。"
    aux=[]
    for source,ref in e["auxiliary"].items():
        if ref["pairs"]:
            matched=sum(t["stroke"]==t["ref"] for t in ref["pairs"])
            aux.append(f"{source}中线同号{matched}/{n}")
        else:
            aux.append(f"{source}为{ref['count']}笔，缺少逐笔对位")
    kai=e["quad"].get("pairs") or []
    if kai:
        ids=[t["stroke"] for t in kai if t["stroke"]!=t.get("ref")]
        text+=f"楷体{e['quad']['ref_count']}笔，几何同号{len(kai)-len(ids)}/{n}。"
        if ids:
            text+=f"异号位置{ids}需结合部件核实。"
    if aux:
        text+="辅助对照"+"、".join(aux)+"。"
    elif not page and not kai:
        text+="缺少可用楷体中线和官方逐笔图，笔顺仍需独立核实。"
    return text


def describe(t,name):
    ends=t["ends"]
    s=f"第{t['stroke']}笔{name}从{tuple(map(round,ends[0]))}至{tuple(map(round,ends[1]))}"
    if t["contacts"]:
        s+="，邻笔为"+"、".join(str(x[0]) for x in t["contacts"])
    return s+f"，自身独占面积{t['exclusive']}。"


def start():
    ap=argparse.ArgumentParser()
    ap.add_argument("--limit",type=int,default=None)
    ap.add_argument("--drafts",action="store_true")
    args=ap.parse_args()
    if args.drafts:
        from bench.book import review_drafts as batch
        focus=batch.suspects()
        strips=read(batch.TARGET/"strips.json")
    else:
        from bench.book import review_solid as batch
    TARGET,EDITS,NOTES,ready=batch.TARGET,batch.EDITS,batch.NOTES,batch.ready
    catalog=read(ROOT/"data/catalog.json")["characters"]
    canvas=read(TARGET/"canvas.json")
    edits=read(EDITS)
    notes=read(NOTES) if NOTES.exists() else {}
    pages=read(TARGET/"official/pages.json")
    records={}
    stats=Counter()
    for idx,(k,(source,qa)) in enumerate(ready()):
        if args.limit is not None and idx>=args.limit:
            break
        path=TARGET/f"glyphs/{k}.json"
        g=read(path)
        e=read(TARGET/f"evidence/{k}.json")
        out_hash=sha(path.read_bytes())
        original_hash=sha((ROOT/f"data/font-inputs/{ord(k):x}.json").read_bytes())
        for item in (e,canvas[k]):
            if (item["glyph_sha256"],item["ink_sha256"])!=(out_hash,original_hash):
                raise ValueError(k+" 底稿或墨迹摘要与测量记录不一致")
        base=read(source)
        changed=[i for i,(s,t,x,y) in enumerate(zip(base["strokes"],g["strokes"],
                       base["medians"],g["medians"],strict=True),1) if (s,x)!=(t,y)]
        src_hash=sha(source.read_bytes())
        if changed:
            if src_hash!=edits[k]["base_sha256"] or sorted(map(int,edits[k]["changes"]))!=changed:
                raise ValueError(k+" 实际改笔与存档不符")
        elif k in edits:
            raise ValueError(k+" 未得到变更")
        sequence=catalog[k]["sequence"]
        count=len(g["strokes"])
        checks=e["checks"]
        if not count==len(sequence)==len(checks):
            raise ValueError(k+" 笔数不符")
        suspects=set(focus.get(k,()) if args.drafts else read(qa)["verdict"]["suspect_strokes"])
        suspects.update(t["stroke"] for t in (e["quad"].get("pairs") or []) if t["stroke"]!=t.get("ref") or t.get("cos",1)<.15)
        suspects.update(changed)
        suspects.update(t["stroke"] for t in checks if t["outside"] or t["self_cross"] or
                        t["comp"]!=1 or t["holes"] or t["line"]==0)
        if not suspects:
            suspects.update(t["stroke"] for t in sorted(checks,key=lambda t:max(t["extents"]))[-2:])
        evidence=[f"evidence/{k}.json","canvas.json"]
        if args.drafts:
            evidence.extend(f"strip-{v:02d}.png" for v in sorted({s[0] for s in strips[k]}))
        if k in pages:
            evidence.append("official/"+pages[k]["image"])
        basis=[edits.get(k,{}).get("reason",""),notes.get(k,""),reference(k,pages.get(k),catalog[k],e)]
        for i in sorted(suspects):
            basis.append(describe(checks[i-1],sequence[i-1][0]))
        outside=round(sum(t["outside"] for t in checks),3)
        loops=sum(t["self_cross"] for t in checks)
        dpr=canvas[k]["supersampled"]
        basis.append(f"并集缺墨{e['missing']}、多墨{e['overflow']}平方单位。中线在本笔外总长{outside}，自交{loops}笔。"
                     f"100像素画布四倍采样最大覆盖差{dpr['peak']}。")
        observations=e["observations"]
        records[k]=dict(strokes=sorted(suspects),changed=bool(changed),changed_strokes=changed,
                        source_sha256=src_hash,glyph_sha256=out_hash,basis="".join(basis),evidence=evidence,
                        font_issue=e["notches"] or None,font_check=dict(original_sha256=original_hash,
                        method="候选凹口的直线斜边与文津字形原始边缘核对"),
                        observations=observations,canvas=dpr)
        if changed:
            records[k]["local_geometry"]=describe_local(base,g,changed)
        stats.update(dict(glyphs=1,strokes=count,changed=bool(changed),changed_strokes=len(changed),
                          official=k in pages,auxiliary=bool(e["auxiliary"]),kai=bool(e["quad"].get("pairs")),
                          no_reference=not (k in pages or e["auxiliary"] or e["quad"].get("pairs")),
                          outside=outside>0,loop=loops>0,multi=any(t["comp"]!=1 or t["holes"] for t in checks),
                          empty=any(t["line"]<=0 for t in checks),ink=max(e["missing"],e["overflow"])>1,
                          notches=bool(e["notches"])))
    for name,data in (("records",records),("summary",dict(stats))):
        tmp=TARGET/f"{name}.tmp"
        tmp.write_text(json.dumps(data,ensure_ascii=False,indent=1)+"\n")
        tmp.replace(TARGET/f"{name}.json")
    print(stats)


if __name__=="__main__":
    start()
