"""Collect independently reviewed direction sheets and bind source signatures."""
from collections import Counter,defaultdict
from draft_shapes8 import OUT,BOOK,ROOT,load_source,read,write,sha,delta,file_key,latest,ref
from draft_shapes6_measure import observe
from draft_shapes8_direction import relative


def ids(ns,n):
    assert ns==sorted(set(ns))
    assert all(0<i<=n for i in ns)
    return ns


def report():
    q=read(OUT/"queue.json")
    defer=read(OUT/"deferred.json")
    current=latest(q)
    visual={}
    for f in sorted((OUT/"visual").glob("batch*.json")):
        z=read(f)
        assert not set(visual)&set(z)
        visual.update(z)
    assert set(q)==set(visual)
    assert set(q)|set(defer)==set(read(OUT/"worklist.json"))
    provenance=read(OUT/"provenance.json")
    gf=ROOT/"../../vendor/gsc/汉字笔顺表_通用规范汉字8105.tsv"
    controls=read(OUT/"analogues.json")
    assert sha(gf)==controls["gf_sha256"]
    source_update=[t for t,h in provenance["files"].items()if sha(BOOK/t)!=h]
    assert not source_update,source_update
    signatures={t:sha(OUT/t)for t in ["provenance.json","queue.json","directions.json","geometry.json","analogues.json"]}
    changed=[]
    for k,z in q.items():
        p=current.get(k)
        if not p or "repairs"in p.parts or not p.is_relative_to(ROOT)or sha(p)!=z["source_glyph_sha256"]:
            changed.append(k)
    if changed:raise ValueError("上游已更新，需重新查看 "+ "".join(changed))
    directions=read(OUT/"directions.json")
    geometry=read(OUT/"geometry.json")
    pictures=read(OUT/"plates/witness.json")
    pens=Counter()
    records={}
    revisions={}
    for k,z in q.items():
        n=z["count"]
        v=visual[k]
        letter=load_source(k,z)
        ext,raw=ref(k,z,OUT)
        source=z["source_glyph_sha256"]
        assert len(letter["strokes"])==len(letter["medians"])==len(z["reference"])==n
        assert z["annex"]in (None,z["reference"])
        if z["official"]:assert z["red"]==n
        m=observe(letter,z["sequence"],ext["kage"]["segments"])
        m.update(display_delta=list(delta(raw,letter["strokes"])),source_sha256=source)
        assert m==geometry[k]
        for pen in m["strokes"]:
            pens.update(total=1,disconnected=int(pen["components"]!=1),outside=int(pen["outside"]>.01),
                        self_intersection=int(not pen["simple"]))
        u=directions[k]
        assert u["source_sha256"]==source
        assert all(relative(a)==u["active"][str(j)]for j,a in enumerate(letter["medians"],1))
        pages=[u["sheet"],*(f"plates/{t}.png"for t,keys in pictures.items()if k in keys)]
        analogue=controls["samples"].get(k)
        if analogue:
            assert analogue["source_sha256"]==source
            assert sha(OUT/analogue["sheet"])==analogue["image_sha256"]
            pages.append(analogue["sheet"])
        overlay=OUT/f"plates/revision-{file_key(k)}.json"
        if overlay.is_file():
            r=read(overlay)
            if r["updated"]==source:
                assert sha(OUT/r["sheet"])==r["sheet_sha256"]
                pages.append(r["sheet"])
        evidence=f"evidence/{file_key(k)}.json"
        write(OUT/evidence,dict(source_sha256=source,source=z,review=v,geometry=m,directions=u,
             gf=controls["gf"].get(k),annex=ext.get("annex"),analogues=analogue,packets=signatures,
             external_rows={t:{a:e[a]for a in ("path","line","sha256")}for t,e in ext["examples"].items()},
             sheets={a:sha(OUT/a)for a in pages}))
        rec=dict(source=z["file"],source_sha256=source,source_glyph_sha256=source,
          glyph_sha256=source,source_font_sha256=z["source_font_sha256"],source_is_current_path=True,
          changed=False,changed_paths=[],changed_medians=[],browser_modified=z["browser_modified"],
          strokes=ids(v["strokes"],n),reviewed_visual=list(range(1,n+1)),
          primitive_indices=ids(v["segments"],z["segments"]),basis=v["basis"]+v["followup"],
          category=v["label"],count=n,display_delta=m["display_delta"],evidence=[evidence,*pages],
          scope="原墨、笔位、笔顺和运笔方向",status="保留父稿，附逐笔方向证据",followup=None)
        records[k]=rec
        if v["followup"]:revisions[k]=v["followup"]
    write(OUT/"records.json",records)
    write(OUT/"reference-notes.json",revisions)
    write(OUT/"unresolved.json",defer)
    summary=dict(reviewed=len(records),changed=0,skipped=len(defer),pens=pens,
       gf=sum(bool(z["official"])for z in q.values()),annex=sum(bool(z["annex"])for z in q.values()),
       extra_examples=sum(bool(z["external"])for z in q.values()),controls=len(controls["samples"]),
       related_characters=len(controls["sources"]),display_diffs=[k for k,r in records.items()if any(r["display_delta"])],
       records_sha256=sha(OUT/"records.json"),gf_sha256=sha(gf))
    write(OUT/"summary.json",summary)
    lines=["# 逐笔方向与字形对照","",
       f'本批 {len(records)+len(defer)} 字，已查 {len(records)} 字 {pens["total"]} 笔，另 {len(defer)} 字由主流程处理。'
       '本批未发现需要换序或反转中线的确证，保留原稿。交口另组复核。此记录不作为验收结论。',"",
       f'直接比对官方 8105 字笔顺表和逐笔红墨 {summary["gf"]} 字，附录 C {summary["annex"]} 字，'
       f'MMH 或 AnimCJK {summary["extra_examples"]} 字。另取 {summary["related_characters"]} 个相同部件字核对 {summary["controls"]} 个疑点字。'
       '原段按 KAGE 采样原顺序展示，允许以不同顺序绘制部件。',"",
       f'100 像素下合成与原字存在差异 {len(summary["display_diffs"])} 字，中线越界超过 0.01 字体单位 {pens["outside"]} 笔，'
       f'自交 {pens["self_intersection"]} 笔，笔形分离 {pens["disconnected"]} 笔。'
       '图板红起绿止，位移横轴右为正、纵轴上为正，笔号从 1 起。',"",
       "对照记录均附原稿、原始字体、参考样本及图板的 SHA-256。与书写方向无关的细名和交口说明见 reference-notes.json。", "",
       "| 字 | 重点笔位 | 原字与外部实样 | 对照图 |","|---|---|---|---|"]
    for k,z in records.items():
        pages=z["evidence"][1:]
        links=" ".join(f"[{t}]({a})"for t,a in zip(["方向","逐笔","部件","修订对照"],pages))
        lines.append(f'| {k} | {"、".join(map(str,z["strokes"]))} | {z["basis"]} | {links} |')
    (OUT/"comparison.md").write_text("\n".join(lines)+"\n",encoding="utf-8")
    assert sha(OUT/"records.json")==summary["records_sha256"] and read(OUT/"records.json")==records
    print(summary)


if __name__=="__main__":
    report()
