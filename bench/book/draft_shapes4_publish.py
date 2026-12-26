"""Publish reviewed interior contact alternatives, preserving immutable source identity."""
from collections import Counter
from draft_shapes4 import BOOK,OUT,read,write,digest,file_key,progress
from draft_shapes2_rebase import latest
from draft_shapes_plates import load_source
from draft_ownership_publish import measured,sha


def publish(root=OUT, *, panels_by_group=None, card=progress):
    notes={}
    for f in sorted((root/"visual").glob("batch*.json")):
        batch=read(f)
        assert not notes.keys()&batch.keys()
        notes.update(batch)
    q=read(root/"queue.json")
    versions=read(root/"refresh.json") if (root/"refresh.json").exists() else {}
    q.update(versions)
    groups=panels_by_group or dict(alternatives="options",extra="more",exchange="seams",restore="patches",tips="caps",new="compare")
    options={n:read(root/f"{n}.json")for n in groups}
    sheets={k:read(root/f"plates/{name}.json")for k,name in groups.items()}
    views=read(root/"plates/index.json")
    refreshed=read(root/"plates/refreshed.json") if versions else {}
    views.update(refreshed)
    selected=read(root/"observed.json")
    active=latest(q)
    assert set(q)==set(views)==set(notes)
    assert {k for k,v in notes.items()if v.get("followup")}<=set(selected)<=set(q)
    assert set(versions)==set(refreshed)
    result={}
    pending={}
    stats=Counter()
    for k,row in q.items():
        g=load_source(k,row)
        src=row["source_glyph_sha256"]
        assert views[k]["source_glyph_sha256"]==src
        native=BOOK/f"data/font-inputs/{ord(k):x}.json"
        assert sha(native)==views[k]["font_sha256"]
        same=k in active and sha(active[k])==src
        comment=selected.get(k,notes[k])
        pick=comment.get("option")
        chosen=None
        alt=g
        reviewed=set(row["affected"])
        for panel in views[k]["panels"]:
            reviewed.update(panel["pair"])
        pages=[x["sheet"]for x in views[k]["panels"]]
        for origin,index in sheets.items():
            if (k in versions)==(origin=="new"):
                pages.extend(x["sheet"] for x in index.get(k,[]))
        pages=list(dict.fromkeys(pages))
        payload=src
        if pick:
            assert not row["browser_modified"]
            assert same, f"new parent for {k}"
            origin,n=pick
            chosen=options[origin][k][n-1]
            assert any(v["option"]==n for v in sheets[origin][k])
            reviewed.update(chosen["strokes"])
            p=(root/chosen["file"]).resolve()
            if "repairs" in p.parts or not p.is_relative_to(root):
                raise ValueError("invalid candidate path")
            payload=sha(p)
            assert chosen["source_glyph_sha256"]==src and payload==chosen["glyph_sha256"]
            alt=read(p)
            assert alt["char"]==k and len(alt["strokes"])==len(g["strokes"])==len(alt["medians"])
            target=root/f"glyphs/{file_key(k)}.json"
            target.parent.mkdir(exist_ok=True)
            tmp=target.with_suffix(".writing")
            tmp.write_bytes(p.read_bytes())
            tmp.replace(target)
            assert sha(target)==payload
        def diff(name):
            return [i for i,(u,v)in enumerate(zip(g[name],alt[name]),1) if u!=v]
        paths,lines=diff("strokes"),diff("medians")
        assert bool(paths)==bool(pick)
        if chosen:
            assert set(paths+lines)<=set(chosen["strokes"])<=reviewed
        checks=measured(read(native)["path"],g,alt,chosen["strokes"] if chosen else [])
        evidence=root/f"evidence/{file_key(k)}.json"
        panels={f"plates/{key}":sha(root/f"plates/{key}") for key in pages}
        write(evidence,dict(source=row,reference=views[k],reading=notes[k],final_note=comment,
            proposal=chosen,source_sha256=src,glyph_sha256=payload,panels=panels,**checks))
        result[k]=dict(source=row["file"],source_sha256=src,source_glyph_sha256=src,
            source_font_sha256=views[k]["font_sha256"],glyph_sha256=payload,
            changed=bool(pick),changed_paths=paths,changed_medians=lines,
            source_is_current_path=same,browser_modified=row["browser_modified"],
            basis=comment["basis"],strokes=sorted(reviewed),scope="局部笔缘与邻笔交会，100像素分笔、放大原墨、落盘轮廓与中线",
            evidence=[str(evidence.relative_to(root)),*panels],followup=comment.get("unresolved"),
            display_delta=checks["display_delta"],status="隔离修订候选" if pick else "原稿附局部对照")
        if comment.get("unresolved"):
            pending[k]=dict(source_sha256=src,glyph_sha256=payload,detail=comment["unresolved"])
        issues=any(m["outside"]>.01 or not m["connected"] or not m["simple"]
                   for m in checks.get("revised_strokes",{}).values())
        stats.update(reviewed=1,changed=int(bool(pick)),paths=len(paths),medians=len(lines),
            union_moved=int(checks.get("union_shift",0)>.01),display_diff=int(any(checks["display_delta"])),
            stroke_issues=int(issues),stale=int(not same),stale_changed=int(bool(pick) and not same))
    write(root/"unresolved.json",pending)
    write(root/"records.json",result)
    write(root/"summary.json",dict(**stats,unresolved=len(pending),records_sha256=sha(root/"records.json")))
    card([k for k,v in result.items() if v["changed"]],done=len(result),total=len(result),
             skipped=len(read(root/"deferred.json")),changed=stats["changed"],stage="核对修订前后",state="working")


if __name__=="__main__":
    publish()
