"""Export version-bound recovered candidates and attach review evidence.

Use the published contact sheets as the record of what was inspected.
The stored outline gate and the original QA verdict remain untouched.
"""
from contextlib import redirect_stdout
from pathlib import Path
import argparse
import os
os.environ["BOOK_DRAFT_GROUP"] = "recovered_review"
from draft_candidates import BOOK, OUT, qa_run, read, save
from draft_edit import digest, export, edits
from draft_panels import panels
from draft_publish import publish


def render():
    selected = "".join(edits())
    with (OUT / 'recheck.log').open('a') as log, redirect_stdout(log):
        export(selected, 'fixed')
        qa_run(OUT / 'fixed', selected)
        panels(selected, 'recheck', 'fixed')


def attach():
    selected = "".join(edits())
    reviewed = read(OUT / "motion.json")
    manifest = read(OUT / "manifest.json")
    assert manifest.keys() == reviewed.keys()
    fixes = read(OUT / "panels/recheck.json")
    assert set(fixes) == set(selected)
    for key in selected:
        assert fixes[key]["glyph_sha256"] == digest(OUT/f"fixed/glyphs/{key}.json")
    with (OUT / 'recheck.log').open('a') as log, redirect_stdout(log):
        publish()
    records = read(OUT/"records.json")
    for key, ref in manifest.items():
        note = reviewed[key]
        record = records[key]
        stem = Path(note["evidence"][-1])
        source_sheet = read(OUT/stem.with_suffix(".json"))[key]
        assert source_sheet["glyph_sha256"] == ref["glyph_sha256"]
        assert record["glyph_sha256"] == digest(OUT/f"glyphs/{key}.json")
        assert record["glyph_sha256"] == read(OUT/f"detail/{key}-qa.json")["verdict"]["glyph_sha256"]
        assert record["source_glyph_sha256"] == digest(OUT/f"pass0/glyphs/{key}.json")
        assert ref["glyph_sha256"] == record["source_glyph_sha256"]
        assert record["changed"] == (key in selected)
        if key in selected:
            assert record["glyph_sha256"] == fixes[key]["glyph_sha256"]
        else:
            assert record["glyph_sha256"] == ref["glyph_sha256"]
        evidence = read(OUT/f"evidence/{key}.json")
        count = len(evidence["rows"])
        assert note["reviewed_visual"] == list(range(1,count+1)), "incorrect stroke count"
        files = note["evidence"] + ["panels/recheck.png"]*(key in selected)
        evidence.update(visual=note, source_manifest=ref, visual_sha256={str(f): digest(OUT/f) for f in files})
        save(OUT/f"evidence/{key}.json",evidence)
        record.update(
            source_native_detail_sha256=ref["detail_sha256"],source_qa_sha256=ref["qa_sha256"],
            reviewed_visual=note["reviewed_visual"], source_stroke_count=count,
            review_scope=note["font_check"]["mode"], median_review=note["median_review"],
            basis=note["basis"]+record["basis"], evidence=record["evidence"]+files,
            strokes=sorted(set(note["strokes"])|set(record["strokes"])))
    save(OUT/"records.json",records)
    assert len(records)==len(reviewed)
    save(OUT/"summary.json",dict(
        reviewed=len(reviewed), changed=len(selected),
        changed_paths=sum(len(o["changed_paths"]) for o in records.values()),
        shapes_with_font_issue=sum(bool(o["font_issue"]) for o in records.values()),
        visible_delta=sum(any(o["display_delta"]) for o in records.values()),
        assembled_sha256=digest(OUT/"records.json")))


if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument('action',choices=['render','attach'])
    options=parser.parse_args()
    {'render':render,'attach':attach}[options.action]()
