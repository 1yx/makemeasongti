"""Attach the per-stroke contact-sheet notes to the bound copies on disk.

No motion assessment or acceptance is inferred from the numbered sheets.
"""
import os
os.environ["BOOK_DRAFT_GROUP"]="recovered_review"
from draft_edit import OUT, read, save, digest
from draft_publish import copy_file


def annotate():
    manifest=read(OUT/"manifest.json")
    notes=read(OUT/"visual.json")
    records=read(OUT/"records.json") if (OUT/"records.json").exists() else {}
    original=OUT/"pass0"
    for k,note in notes.items():
        if records.get(k,{}).get("changed"):continue
        ref=manifest[k]
        filename=original/f"glyphs/{k}.json"
        qa=original/f"detail/{k}-qa.json"
        check=original/f"detail/{k}-check.json"
        detail=original/f"detail/{k}.json"
        q=read(qa)
        d=read(detail)
        assert ref["glyph_sha256"]==digest(filename)==q["verdict"]["glyph_sha256"]
        assert ref["qa_sha256"]==digest(qa)
        assert ref["detail_sha256"]==d["review_source_detail"]
        assert (OUT/note["sheet"]).is_file()
        count=len(d["names"])
        observed=note["reviewed_visual"]
        issues=[]
        if observed!=list(range(1,count+1)):
            issues.append("图上笔号与上游笔数不一致")
        if note["strokes"]:issues.append("需要单笔对照")
        record=dict(note,source_glyph_sha256=ref["glyph_sha256"],
                    glyph_sha256=ref["glyph_sha256"],source_sha256=ref["detail_sha256"],
                    source_qa_sha256=ref["qa_sha256"],qa_complete=True,finalized=True,
                    changed_paths=[],changed_medians=[],source_stroke_count=count,
                    visual_followup=issues,review_scope="原字叠加分笔图",
                    reading_sheet_sha256=digest(OUT/note["sheet"]),
                    historical_check_sha256=read(check)["verdict"]["glyph_sha256"])
        for f in (filename,qa,detail,check):
            copy_file(f,OUT/f.relative_to(original))
        save(OUT/f"evidence/{k}.json",dict(visual=note,source=ref,
            qa=digest(qa),detail=digest(detail),stroke_count=count,visual_followup=issues))
        record["evidence"]=[*record["evidence"],f"evidence/{k}.json"]
        records[k]=record
    save(OUT/"records.json",records)


if __name__=="__main__":
    annotate()
