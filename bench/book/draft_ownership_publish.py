"""Bundle isolated, visually reviewed alternatives, never QA verdicts."""
from collections import Counter
from pathlib import Path

from draft_ownership import ROOT, BOOK, OUT, read, write, digest, latest
from draft_ownership_search import source
from bench.book.artifacts import file_key
from bench.book.independent import mask
from engine.outlines import shape, parse
from shapely.ops import unary_union
from shapely.geometry import LineString


def sha(path):
    return digest(path.read_bytes())


def delta(raw, strokes):
    diff=mask([raw])-mask(strokes)
    return [int((diff>=160).sum()),int((diff<=-160).sum())]


def measured(raw,original,current,participating):
    original_delta=delta(raw,original["strokes"])
    display_delta=delta(raw,current["strokes"]) if participating else original_delta
    result=dict(display_delta=display_delta, original_display_delta=original_delta)
    if not participating:
        return result
    footprints=[]
    for g in (original,current):
        # Include both touching strokes: a duplicate wedge can be removed
        # from one outline while the second one already carries all its ink.
        footprints.append(unary_union([shape(parse(g["strokes"][j-1])) for j in participating]))
    result["union_shift"]=round(footprints[0].symmetric_difference(footprints[1]).area,6)
    paths={}
    for j in participating:
        p=shape(parse(current["strokes"][j-1]))
        m=LineString(current["medians"][j-1])
        paths[j]=dict(area=p.area, connected=p.geom_type=="Polygon", simple=m.is_simple,
                      outside=round(m.difference(p).length,4), start=list(m.coords[0]),end=list(m.coords[-1]))
    result["revised_strokes"]=paths
    return result


def publish():
    versions=read(OUT/"plates/index.json")
    queue=read(OUT/"queue.json")
    hits=read(OUT/"proposals.json")
    focus=list(read(OUT/"focus.json"))
    reviewed=read(OUT/"observed.json")
    current=read(BOOK/"manifest.json")
    raw_notes={}
    for f in (OUT/"visual").glob("batch*.json"):
        raw_notes.update(read(f))
    assert set(raw_notes)==set(versions)
    result={}
    stats=Counter()
    for k,note in raw_notes.items():
        ref=versions[k]
        g=source(k,ref)
        if g is None:
            raise ValueError("raw source modified")
        p=ROOT/ref["file"]
        font=BOOK/f"data/font-inputs/{ord(k):x}.json"
        assert sha(font)==ref["original_sha256"]
        raw=read(font)["path"]
        revised=reviewed.get(k,{}).get("revision",False)
        row=hits[k][0] if revised else None
        if row:
            assert len(hits[k])==1 and ref["source_glyph_sha256"]==row["source_glyph_sha256"]
        path=OUT/row["file"] if row else p
        edited=read(path)
        assert edited["char"]==g["char"]==k
        assert len(edited["strokes"])==len(edited["medians"])==ref["stroke_count"]
        assert all(1<=j<=ref["stroke_count"] for j in note["strokes"])
        paths=[j+1 for j,(a,b) in enumerate(zip(g["strokes"],edited["strokes"])) if a!=b]
        medians=[j+1 for j,(a,b) in enumerate(zip(g["medians"],edited["medians"])) if a!=b]
        if revised:
            assert paths and set(paths+medians)<=set(row["strokes"])
        else:
            assert not paths and not medians
        data=measured(raw,g,edited,row["strokes"] if row else [])
        workfile=OUT/"glyphs"/f"{file_key(k)}.json"
        workfile.parent.mkdir(exist_ok=True)
        tmp=workfile.with_suffix(".writing")
        tmp.write_bytes(path.read_bytes())
        tmp.replace(workfile)
        assert sha(workfile)==(row["glyph_sha256"] if revised else ref["source_glyph_sha256"])
        sheet=OUT/"plates"/ref["parts"]
        proof=[sheet]
        if k in focus:
            order=focus.index(k)+1
            proof.append(OUT/"plates"/f"focus{order}.png")
            if revised:
                proof.append(OUT/"plates"/f"revised{order}.png")
        evidence=OUT/f"evidence/{file_key(k)}.json"
        record=dict(source=ref["file"],source_glyph_sha256=ref["source_glyph_sha256"],
            source_sha256=ref["source_glyph_sha256"], glyph_sha256=sha(workfile),
            source_is_current_path=latest(k,current[k])==p.resolve(),changed=revised,
            changed_paths=paths,changed_medians=medians,strokes=note["strokes"],
            display_delta=data["display_delta"],evidence=[str(evidence.relative_to(OUT))]+[str(f.relative_to(OUT)) for f in proof],
            source_font_sha256=ref["original_sha256"],reviewed_visual=list(range(1,ref["stroke_count"]+1)),
            basis=reviewed[k]["outcome"] if k in reviewed else note["basis"],
            followup=None if k in reviewed else note.get("followup"),
            scope="100 像素分笔轮廓与邻笔归属",
            status="隔离修订候选" if revised else "保留原稿，仅附归属复核证据")
        write(evidence,dict(source=ref,source_glyph_sha256=ref["source_glyph_sha256"],
            glyph_sha256=record["glyph_sha256"],reading_note=note,focus_review=reviewed.get(k),
            observation=record["basis"],comparison={str(f.relative_to(OUT)):sha(f) for f in proof},
            candidate=row,**data))
        result[k]=record
        stats.update(reviewed=1,changed=int(bool(revised)),paths=len(paths),medians=len(medians),
                     changed_total_ink=int(data.get("union_shift",0)>.015),visible_delta=int(any(data["display_delta"])),
                     changed_visible_delta=int(revised and any(data["display_delta"])),
                     changed_noncurrent=int(revised and not record["source_is_current_path"]))
    write(OUT/"records.json",result)
    write(OUT/"summary.json",dict(**stats,deferred=sum(v["deferred"] for v in queue.values()),
        records_sha256=sha(OUT/"records.json")))
    write(OUT/"deferred.json",{k:"主流程复核" for k,v in queue.items() if v["deferred"]})
    write(BOOK/"agents/drafts.json",dict(stage="邻笔复核交稿",task="邻笔归属复查",upstream="落盘稿件",
        released=len(result),prior_extra=174,phase="verify",done=len(result),total=len(result),
        changed=stats["changed"],skipped=len(queue)-len(result),status="done",keys="".join(hits)[:8]))


if __name__=="__main__":
    publish()
