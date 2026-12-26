"""Bind visual notes and optional corrections to immutable source hashes.

This is an evidence packager. It does not set a release/acceptance verdict.
"""
from collections import Counter
from pathlib import Path

from draft_shapes import BOOK, ROOT, OUT, read, write, digest, progress, file_key
from draft_shapes_plates import load_source
from draft_ownership_publish import measured


def sha(path):
    return digest(path.read_bytes())


def publish():
    observations = {}
    for notes in (OUT / "visual").glob("batch*.json"):
        group = read(notes)
        assert observations.keys().isdisjoint(group)
        observations.update(group)
    versions = read(OUT / "plates/index.json")
    queue = read(OUT / "queue.json")
    focus = read(OUT / "focus.json")
    extra = read(OUT / "observed.json")
    alternatives = read(OUT / "alternatives.json")
    current = read(BOOK / "manifest.json")
    assert set(queue) == set(observations) == set(versions)
    assert set(extra) == set(focus) == {k for k,n in observations.items() if n.get("followup")}
    stats, records = Counter(), {}
    for key, row in queue.items():
        g = load_source(key,row)
        v = versions[key]
        p = (ROOT / row["file"]).resolve()
        source = row["source_glyph_sha256"]
        assert source == v["source_glyph_sha256"]
        native = BOOK / f"data/font-inputs/{ord(key):x}.json"
        assert sha(native) == v["font_sha256"]
        proof = [OUT / "plates" / v["sheet"]]
        comment = extra.get(key, {})
        note = observations[key]
        reviewed = sorted(set(v["inspected"] + v["neighbors"] + focus.get(key,[])))
        if key in focus:
            page = list(focus).index(key)+1
            proof.append(OUT / "plates" / f"focus{page}.png")
        changed = comment.get("revision", False)
        proposal = None
        edited = g
        path = p
        if changed:
            assert not row["browser_modified"]
            proposal, = alternatives[key]
            assert source == proposal["source_glyph_sha256"]
            path = (OUT / proposal["file"]).resolve()
            if not path.is_relative_to(OUT) or "repairs" in path.parts:
                raise ValueError("proposal outside isolated edits")
            assert sha(path) == proposal["glyph_sha256"]
            edited = read(path)
            proof.append(OUT / "plates" / f"revised{page}.png")
        assert edited["char"] == key
        assert len(edited["strokes"]) == len(edited["medians"]) == len(g["strokes"])
        assert all(1 <= j <= len(g["strokes"]) for j in reviewed)
        def differences(name):
            return [j for j,(a,b) in enumerate(zip(g[name],edited[name]),1) if a!=b]
        outlines = differences("strokes")
        lines = differences("medians")
        assert changed == bool(outlines or lines)
        if changed:
            assert set(outlines+lines) <= set(proposal["strokes"]) <= set(reviewed)
        raw = read(native)["path"]
        data = measured(raw, g, edited, proposal["strokes"] if changed else [])
        destination = OUT / "glyphs" / f"{file_key(key)}.json"
        destination.parent.mkdir(exist_ok=True)
        tmp = destination.with_suffix(".writing")
        tmp.write_bytes(path.read_bytes())
        tmp.replace(destination)
        ink = sha(destination)
        assert ink == (proposal["glyph_sha256"] if changed else source)
        active = Path(current[key]).resolve()
        same_path = p == active
        same_version = same_path and sha(p)==source
        evidence = OUT / "evidence" / f"{file_key(key)}.json"
        statement = comment.get("basis", note["basis"])
        write(evidence, dict(source=row, index=v, source_glyph_sha256=source, glyph_sha256=ink,
            reading_note=note, focused_review=comment, observation=statement, proposal=proposal,
            comparison={str(f.relative_to(OUT)):sha(f) for f in proof}, **data))
        records[key] = dict(source=row["file"], source_glyph_sha256=source, source_sha256=source,
            source_is_current_path=same_version, glyph_sha256=ink, source_font_sha256=v["font_sha256"],
            changed=changed, changed_paths=outlines, changed_medians=lines,
            strokes=reviewed, target_strokes=v["inspected"], browser_modified=row["browser_modified"],
            display_delta=data["display_delta"], font_observation=comment.get("source_style"),
            basis=statement, scope="100 像素原墨与疑笔局部，邻接边缘和中线",
            evidence=[str(f.relative_to(OUT)) for f in [evidence,*proof]],
            status="隔离修订候选" if changed else "保留原稿，仅附局部复核证据")
        stats.update(reviewed=1, changed=int(changed), paths=len(outlines), medians=len(lines),
            targets=len(v["inspected"]), edited_union_moved=int(data.get("union_shift",0)>.01),
            visible_delta=int(any(data["display_delta"])), changed_visible=int(changed and any(data["display_delta"])),
            source_path_changed=int(not same_version), edited_stale=int(changed and not same_version),
            browser_protected=int(row["browser_modified"]))
    write(OUT / "records.json", records)
    summary = read(OUT / "workload.json")
    skips = summary["covered"] + summary["deferred"]
    write(OUT / "summary.json",dict(**stats, records_sha256=sha(OUT/"records.json"), skipped=skips))
    progress(alternatives,done=len(records),total=len(records),changed=stats["changed"],
             skipped=skips,state="done",stage="笔形复核交稿")


if __name__ == "__main__":
    publish()
