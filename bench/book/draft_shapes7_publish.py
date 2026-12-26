"""Write the reviewed local options with their original and replacement hashes.

All geometry measurements below are collected after the visual decision.
They document the outlines and do not grant final acceptance.
"""
from collections import Counter
from shapely.geometry import LineString
from draft_shapes7 import OUT,BOOK,ROOT,read,write,digest,progress,file_key,latest
from draft_shapes_plates import load_source
from draft_ownership_publish import measured,sha
from draft_ownership_geometry import PX,shape,parse


def observations(native,g,selection):
    original=shape(parse(native))
    result={}
    for i in selection:
        p=shape(parse(g["strokes"][i-1]))
        a=LineString(g["medians"][i-1])
        edge=p.boundary
        supported=edge.intersection(original.boundary.buffer(.25)).length
        met={j:round(p.intersection(shape(parse(g["strokes"][j-1]))).area/PX**2,3)
            for j in selection if j!=i}
        result[i]=dict(body_px2=round(p.area/PX**2,3),
            outline_px=round(edge.length/PX,3),on_native_px=round(supported/PX,3),
            overlap_px2=met,outside=round(a.difference(p).length,5),simple=a.is_simple,
            joined=p.geom_type=="Polygon",axis_px=round(a.length/PX,3))
    return result


def collect():
    groups={"alternatives":"options","flank":"flanks","junction":"joins"}
    candidates={n:read(OUT/f"{n}.json")for n in groups}
    sheets={n:read(OUT/f"plates/{f}.json")for n,f in groups.items()}
    q=read(OUT/"queue.json")
    latest_rows=latest(q)
    source_views=read(OUT/"plates/index.json")
    chosen=read(OUT/"observed.json")
    focus=list(read(OUT/"focus.json"))
    notes={}
    for f in (OUT/"visual").glob("batch*.json"):
        assert not set(read(f))&set(notes)
        notes.update(read(f))
    assert set(notes)==set(q)==set(source_views)
    cards={}
    counts=Counter()
    table=[]
    for k,z in q.items():
        original=load_source(k,z)
        src=z["source_glyph_sha256"]
        assert src==source_views[k]["source_glyph_sha256"]
        assert k in latest_rows and sha(latest_rows[k])==src, f"父版已更新 {k}"
        font=BOOK/f"data/font-inputs/{ord(k):x}.json"
        assert source_views[k]["font_sha256"]==sha(font)
        native=read(font)["path"]
        if z["browser_modified"]:
            post=read(BOOK/f"postflight/records/{file_key(k)}.json")
            assert post["sha256"]==src and post["complete"]
        note=chosen.get(k,notes[k])
        info=note.get("option")
        views=source_views[k]["panels"]
        touched={i for panel in views for i in panel["pair"]}
        pages=[panel["sheet"]for panel in views]
        if k in focus:
            pages.append("close"+str(focus.index(k)//5+1)+".png")
        plan=None
        proposal=original
        target_sha=src
        if info:
            subset,num=info
            plan=candidates[subset][k][num-1]
            assert plan["source_glyph_sha256"]==src
            pics=[row["sheet"]for row in sheets[subset][k] if row["option"]==num]
            assert pics
            pages.extend(pics)
            touched.update(plan["strokes"])
            f=(OUT/plan["file"]).resolve()
            assert f.is_relative_to(OUT) and "repairs" not in f.parts
            assert sha(f)==plan["glyph_sha256"]
            target_sha=sha(f)
            proposal=read(f)
            assert proposal["char"]==k
        def differences(field):
            return [i for i,(a,b)in enumerate(zip(original[field],proposal[field],strict=True),1)if a!=b]
        path_edits=differences("strokes")
        axis_edits=differences("medians")
        assert bool(path_edits)==bool(info)
        assert set(path_edits+axis_edits)<=touched
        ids=sorted(touched)
        p=observations(native,original,ids)
        t=observations(native,proposal,ids)
        comparison=measured(native,original,proposal,ids if info else [])
        if info:
            destination=OUT/f"glyphs/{file_key(k)}.json"
            destination.parent.mkdir(exist_ok=True)
            tmp=destination.with_suffix(".writing")
            tmp.write_bytes(f.read_bytes())
            tmp.replace(destination)
            assert sha(destination)==target_sha
        metrics={}
        for i in path_edits:
            a,b=[shape(parse(g["strokes"][i-1]))for g in (original,proposal)]
            metrics[i]=dict(removed_px2=round(a.difference(b).area/PX**2,4),restored_px2=round(b.difference(a).area/PX**2,4),
               max_edge_shift_px=round(a.boundary.hausdorff_distance(b.boundary)/PX,4))
        panels={f"plates/{page}":sha(OUT/f"plates/{page}")for page in pages}
        detail=f"evidence/{file_key(k)}.json"
        write(OUT/detail,dict(source=z,prior=notes[k],chosen=note,proposal=plan,source_sha256=src,
              glyph_sha256=target_sha,before=p,after=t,changes=metrics,panels=panels,**comparison))
        cards[k]=dict(source=z["file"],source_sha256=src,source_glyph_sha256=src,
             source_font_sha256=sha(font),glyph_sha256=target_sha,changed=bool(info),
             changed_paths=path_edits,changed_medians=axis_edits,source_is_current_path=True,
             browser_modified=z["browser_modified"],strokes=ids,basis=note["basis"],
             evidence=[detail,*panels],scope="原字笔缘与邻笔交会，100像素分笔及局部原墨",followup=None,
             display_delta=comparison["display_delta"],status="隔离修订候选" if info else "保留并附局部对照")
        counts.update(reviewed=1,changed=int(bool(info)),paths=len(path_edits),medians=len(axis_edits),
             browser_reviewed=int(z["browser_modified"]),browser_revised=int(z["browser_modified"] and bool(info)),
             union_moved=int(comparison.get("union_shift",0)>.01),display_diff=int(any(comparison["display_delta"])),
             stroke_issues=int(any(not h["joined"] or not h["simple"] or h["outside"]>.01 for h in t.values())))
        def src_len(n):
            return "+".join(str(i)for i in n)
        exposure="，".join(f"{i}笔 {p[i]['on_native_px']:.1f}/{p[i]['outline_px']:.1f}"for i in z["affected"])
        overlaps="，".join(f"{i}/{j} {size}" for i in p for j,size in p[i]["overlap_px2"].items()if j>i)
        item="修"+src_len(path_edits)if info else "保留"
        table.append(f'|{k}|{item}|{src_len(ids)}|{exposure}|{overlaps}|{note["basis"]}|')
    write(OUT/"records.json",cards)
    write(OUT/"unresolved.json",read(OUT/"deferred.json"))
    summary=dict(**counts,delegated_or_deferred=len(read(OUT/"deferred.json")),
        records_sha256=sha(OUT/"records.json"))
    write(OUT/"summary.json",summary)
    text=["# 内部笔缘的保留与修订依据","",
          f"复核 {len(q)} 字，其中 {counts['changed']} 字另交候选。其余分工见 deferred.json。"
          "成稿与中线仍须独立终验。",
          "","按 100 像素显示折算。原墨边长度取该笔轮廓贴原字边界 0.25 字体单位以内部分。"
          "下表列修改前露边和两笔原有重叠面积，只解释外形，不据此选稿。"
          "完整前后面积、笔缘移动、交会处中线及签名见 evidence 目录。",
          "","|字|处理笔号|复核笔号|原墨边/总边长（px）|相交面积（px²）|说明|","|---|---|---|---|---|---|",*table]
    (OUT/"comparison.md").write_text("\n".join(text)+"\n",encoding="utf-8")
    print(summary)
    for k,z in cards.items():
        if z["changed"]:print(k,z["changed_paths"],z["changed_medians"],z["glyph_sha256"])


if __name__=="__main__":
    collect()
