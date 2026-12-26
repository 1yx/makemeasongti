"""Publish reviewed endpoint alternatives, preserving immutable source identity."""
from collections import Counter
from draft_shapes3 import BOOK,OUT,read,write,digest,file_key,progress
from draft_shapes2_rebase import latest
from draft_shapes_plates import load_source
from draft_ownership_publish import measured,sha


def publish():
    notes={}
    for f in sorted((OUT/"visual").glob("batch*.json")):
        batch=read(f)
        assert not notes.keys()&batch.keys()
        notes.update(batch)
    q=read(OUT/"queue.json")
    options={n:read(OUT/f"{n}.json")for n in ("alternatives","extra")}
    sheets={k:read(OUT/f"plates/{name}.json")for k,name in (("alternatives","options"),("extra","more"))}
    views=read(OUT/"plates/index.json")
    selected=read(OUT/"observed.json")
    active=latest(q)
    assert set(q)==set(views)==set(notes)
    assert set(selected)=={k for k,v in notes.items()if v.get("followup")}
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
        for group in read(OUT/"focus.json").get(k,[]):
            reviewed.update(group)
        pages=[x["sheet"]for x in views[k]["panels"]]
        for origin,index in sheets.items():
            pages.extend(x["sheet"] for x in index.get(k,[]))
        pages=list(dict.fromkeys(pages))
        payload=src
        if pick:
            assert not row["browser_modified"]
            assert same, f"new parent for {k}"
            origin,n=pick
            chosen=options[origin][k][n-1]
            assert sheets[origin][k][n-1]["option"]==n
            p=(OUT/chosen["file"]).resolve()
            if "repairs" in p.parts or not p.is_relative_to(OUT):
                raise ValueError("invalid candidate path")
            payload=sha(p)
            assert chosen["source_glyph_sha256"]==src and payload==chosen["glyph_sha256"]
            alt=read(p)
            assert alt["char"]==k and len(alt["strokes"])==len(g["strokes"])==len(alt["medians"])
            target=OUT/f"glyphs/{file_key(k)}.json"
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
            assert set(paths+lines)<=set(chosen["pair"])<=reviewed
        checks=measured(read(native)["path"],g,alt,chosen["pair"] if chosen else [])
        evidence=OUT/f"evidence/{file_key(k)}.json"
        panels={f"plates/{key}":sha(OUT/f"plates/{key}") for key in pages}
        write(evidence,dict(source=row,reference=views[k],reading=notes[k],final_note=comment,
            proposal=chosen,source_sha256=src,glyph_sha256=payload,panels=panels,**checks))
        result[k]=dict(source=row["file"],source_sha256=src,source_glyph_sha256=src,
            source_font_sha256=views[k]["font_sha256"],glyph_sha256=payload,
            changed=bool(pick),changed_paths=paths,changed_medians=lines,
            source_is_current_path=same,browser_modified=row["browser_modified"],
            basis=comment["basis"],strokes=sorted(reviewed),scope="端部交会与邻笔，100像素播放顺序、原字和异体字形",
            evidence=[str(evidence.relative_to(OUT)),*panels],followup=comment.get("unresolved"),
            display_delta=checks["display_delta"],status="隔离修订候选" if pick else "原稿附局部对照")
        if comment.get("unresolved"):
            pending[k]=dict(source_sha256=src,glyph_sha256=payload,detail=comment["unresolved"])
        issues=any(m["outside"]>.01 or not m["connected"] or not m["simple"]
                   for m in checks.get("revised_strokes",{}).values())
        stats.update(reviewed=1,changed=int(bool(pick)),paths=len(paths),medians=len(lines),
            union_moved=int(checks.get("union_shift",0)>.01),display_diff=int(any(checks["display_delta"])),
            stroke_issues=int(issues),stale=int(not same),stale_changed=int(bool(pick) and not same))
    write(OUT/"unresolved.json",pending)
    write(OUT/"records.json",result)
    write(OUT/"summary.json",dict(**stats,unresolved=len(pending),records_sha256=sha(OUT/"records.json")))
    progress([k for k,v in result.items() if v["changed"]],done=len(result),total=len(result),
             skipped=len(read(OUT/"deferred.json")),changed=stats["changed"],stage="端部复核交稿",state="done")


if __name__=="__main__":
    publish()
