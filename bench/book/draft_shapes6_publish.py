"""Freeze the human reading with its current parent and raw witnesses. No gate."""
from collections import Counter,defaultdict
from draft_shapes6 import BOOK,OUT,ROOT,digest,read,write,file_key,load_source
from draft_shapes6_measure import active
from draft_shapes6_panels import ref
from draft_ownership_publish import delta


def sha(f):
    return digest(f.read_bytes())


def notes(name):
    by_char={}
    for f in (OUT/"visual").glob(name+"*.json"):
        for k,v in read(f).items():
            assert k not in by_char
            by_char[k]=v
    return by_char


def checked(seq,total):
    assert len(seq)==len(set(seq))
    assert all(1<=i<=total for i in seq)
    return sorted(seq)


def publish():
    q=read(OUT/"current.json")
    active_rows=active()
    assert all(active_rows[k]["source_glyph_sha256"]==z["source_glyph_sha256"] for k,z in q.items())
    frozen=read(OUT/"observation.json")
    visual=notes("batch")
    ext=notes("external")
    assert set(q)==set(frozen)==set(visual)
    assert set(ext)=={k for k,z in q.items()if z["external"]}
    sheets=read(OUT/"plates/index.json")
    tips=read(OUT/"plates/tips.json")
    tipnotes=read(OUT/"visual/tips.json")
    evidence={}
    groups=defaultdict(list)
    records={}
    discrepancies={}
    names={}
    panels={}
    for name in [*sheets,*tips,"update"]:
        f=OUT/f"plates/{name}.png"
        if f.is_file():panels[name]=sha(f)
    for detail in tipnotes["details"]:
        for k,a in detail.get("strokes",{}).items():
            names[k]=dict(strokes=a,note=detail["basis"])
    for k,z in q.items():
        s,raw=ref(k,z)
        g=load_source(k,z)
        count=z["count"]
        assert count==len(g["strokes"])==len(g["medians"])==len(z["reference"])
        if z["official"]:assert z["red"]==count
        src=z["source_glyph_sha256"]
        obs=frozen[k]
        assert src==obs["source_sha256"]
        d=visual[k]
        ids=checked(d["strokes"],count)
        primitive_ids=checked(d["segments"],z["segments"])
        if k in ext:checked(ext[k]["strokes"],count)
        pages=[name for name,l in sheets.items()if k in l]
        if "prior_sha256" in z:pages=["update"]
        extra=[]
        for name,pairs in tips.items():
            hits=[i for a,i in pairs if a==k]
            if hits:
                extra.extend(hits)
                pages.append(name)
        pages={f"plates/{a}.png":panels[a]for a in pages}
        check=delta(raw,g["strokes"])
        ann=s.get("annex")
        if ann and ann["code"]!=z["reference"]:
            discrepancies[k]=dict(reference=z["reference"],annex=ann["code"],source=ann,
              differences=[i+1 for i,(a,b) in enumerate(zip(z["reference"],ann["code"],strict=True)) if a!=b])
        if "目录细名" in d.get("followup",""):
            names[k]=dict(strokes=ids,note=d["followup"])
        group=d["label"]
        basis=d["basis"]+d["followup"]
        fn=f"evidence/{file_key(k)}.json"
        write(OUT/fn,dict(sha256=src,source=z,visual=d,external_note=ext.get(k),observations=obs,
             tip_ids=sorted(extra),tips=tipnotes["details_other"].get(k),source_font_sha256=z["source_font_sha256"],
             comparison=pages,display_delta=check,pdf_c=ann))
        records[k]=dict(source=z["file"],source_sha256=src,source_glyph_sha256=src,
          glyph_sha256=src,source_font_sha256=z["source_font_sha256"],source_is_current_path=True,changed=False,
          changed_paths=[],changed_medians=[],browser_modified=False,strokes=ids,
          reviewed_visual=list(range(1,count+1)),primitive_indices=primitive_ids,
          external_note=ext.get(k),basis=basis,category=group,count=count,display_delta=check,
          evidence=[fn,*pages],scope="实际笔数与笔位，原字轮廓和中线、外部原段、标准笔码与逐笔实样",
          status="保留父稿并附笔数复核证据",followup=None)
        groups[group].append(dict(char=k,strokes=ids,segments=primitive_ids,basis=basis))
    write(OUT/"records.json",records)
    write(OUT/"classified.json",groups)
    write(OUT/"reference-discrepancies.json",discrepancies)
    write(OUT/"stroke-name-notes.json",names)
    write(OUT/"unresolved.json",read(OUT/"deferred.json"))
    numbers=Counter()
    for o in frozen.values():
        for row in o["strokes"]:
            numbers.update(total=1,disjoint=int(row["components"]!=1),outside=int(row["outside"]>.01),
                           non_simple=int(not row["simple"]))
    summary=dict(reviewed=len(records),changed=0,deferred=len(read(OUT/"deferred.json")),strokes=numbers,
        groups={g:len(rows)for g,rows in groups.items()},additional_examples=len(ext),
        tips=sum(map(len,tips.values())),gf=sum(bool(v["red"])for v in q.values()),
        appendix=sum(bool(v["annex"])for v in q.values()),mixed_code_reference=len(discrepancies),
        fine_name_notes=len(names),source_updates=[k for k,v in q.items()if "prior_sha256"in v],
        display_diffs=[k for k,v in records.items()if any(v["display_delta"])],
        records_sha256=sha(OUT/"records.json"))
    write(OUT/"summary.json",summary)
    content=["# 参考笔数分歧复查","",
        f"分流 {len(records)+summary['deferred']} 字，核对 {len(records)} 字 {numbers['total']} 笔。"
        f"保留父稿，另 {summary['deferred']} 字隔离，见 deferred.json。此处只列原墨和对照事实，不作验收。",
        "",f"有 GF 标准逐笔红墨 {summary['gf']} 字，附录 C 笔顺码 {summary['appendix']} 字，"
        f"MMH 或 AnimCJK 实样 {len(ext)} 字。外部资料可能分段、重绘或收录异体，原段号码只用于定位。",
        "",f"实笔的中线超出轮廓超过 0.01 字体单位 {numbers['outside']} 笔，"
        f"多片 {numbers['disjoint']} 笔，自交 {numbers['non_simple']} 笔。"
        f"另看 {summary['tips']} 笔的等大分笔及放大图。","",
        "原段按 KAGE 本地采样文件的原顺序，笔号按成稿顺序，均从 1 开始。"
        "每字证据、原始资料指纹及图板指纹见 records.json、evidence/ 和 provenance.json。"]
    for group,items in groups.items():
        content.extend(["",f"## {group}（{len(items)} 字）","","| 字 | 核对笔号 | 原段 | 依据 |","|---|---|---|---|"])
        for v in items:
            k=v["char"]
            detail=ext.get(k,{}).get("note","")
            pens="、".join(map(str,v["strokes"]))
            segments="、".join(map(str,v["segments"]))
            content.append(f'| {k} | {pens} | {segments} | {v["basis"]}{detail} |')
    (OUT/"comparison.md").write_text("\n".join(content)+"\n",encoding="utf-8")
    print(summary)


if __name__=="__main__":
    publish()
