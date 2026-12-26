"""Bind visual notes and optional corrections to immutable source hashes.

This is an evidence packager. It does not set a release/acceptance verdict.
"""
from collections import Counter
from pathlib import Path

from draft_shapes2 import BOOK, ROOT, OUT, read, write, digest, progress, file_key
from draft_shapes_plates import load_source
from draft_ownership_publish import measured
from draft_shapes2_rebase import latest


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
    alternatives={n:read(OUT/f"{n}.json") for n in ("alternatives","fine","seams","caps","rebased","tips")}
    pages={n:read(OUT/f"plates/{n}.json") for n in
           ("comparisons","fine","additional","others","corners","seams","caps","rebased","tips")}
    current=latest(queue)
    newer=read(OUT/"superseded.json")
    unresolved={}
    assert set(queue) == set(observations) == set(versions)
    assert set(focus) <= set(extra) <= set(queue)
    stats, records = Counter(), {}
    for key, oldrow in queue.items():
        row=newer.get(key,oldrow)
        g=load_source(key,row)
        v = versions[key]
        p = (ROOT / row["file"]).resolve()
        source = row["source_glyph_sha256"]
        assert oldrow["source_glyph_sha256"] == v["source_glyph_sha256"]
        native = BOOK / f"data/font-inputs/{ord(key):x}.json"
        assert sha(native) == v["font_sha256"]
        proof = [OUT / "plates" / v["sheet"]]
        comment = extra.get(key, {})
        note = observations[key]
        reviewed = sorted(set(v["inspected"] + v["neighbors"] + focus.get(key,[])))
        proof_index={}
        for stage,collection in pages.items():
            entry=collection.get(key,[])
            if isinstance(entry,dict):
                entry=[entry]
            if entry:
                proof_index[stage]=entry
            for cell in entry:
                if "indices" in cell:
                    reviewed.extend(cell["indices"])
                proof.append(OUT/"plates"/cell["sheet"])
        reviewed=sorted(set(reviewed))
        proof=list(dict.fromkeys(proof))
        changed = comment.get("revision", False)
        proposal = None
        edited = g
        path = p
        if changed:
            assert not row["browser_modified"]
            origin=comment["ledger"]
            proposal, = alternatives[origin][key]
            assert key in pages["comparisons" if origin=="alternatives" else origin] or key in pages["additional"]
            assert source == proposal["source_glyph_sha256"]
            path = (OUT / proposal["file"]).resolve()
            if not path.is_relative_to(OUT) or "repairs" in path.parts:
                raise ValueError("proposal outside isolated edits")
            assert sha(path) == proposal["glyph_sha256"]
            edited = read(path)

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
        active=current.get(key)
        same_path = p == active
        same_version = same_path and sha(p)==source
        if changed: assert same_version, f"stale candidate {key}"
        evidence = OUT / "evidence" / f"{file_key(key)}.json"
        statement = comment.get("basis", note["basis"])
        if changed:
            amendments=list(dict.fromkeys(
                f"{x['owner']}、{x['neighbor']}笔交会处{x['kind']}" for x in proposal["sites"]))
            if not comment.get("basis"):
                statement="原字与分笔对照，"+"，".join(amendments)
        if comment.get("unresolved"):
            unresolved[key]=dict(source_sha256=source,glyph_sha256=ink,detail=comment["unresolved"],
                                  evidence=str(evidence.relative_to(OUT)))
        write(evidence, dict(source=row, index=v, comparisons=proof_index, source_glyph_sha256=source, glyph_sha256=ink,
            reading_note=note, focused_review=comment, observation=statement, proposal=proposal,
            comparison={str(f.relative_to(OUT)):sha(f) for f in proof}, **data))
        records[key] = dict(source=row["file"], source_glyph_sha256=source, source_sha256=source,
            source_is_current_path=same_version, glyph_sha256=ink, source_font_sha256=v["font_sha256"],
            changed=changed, changed_paths=outlines, changed_medians=lines,
            strokes=reviewed, target_strokes=v["inspected"], browser_modified=row["browser_modified"],
            display_delta=data["display_delta"], font_observation=comment.get("source_style"),
            basis=statement, scope="100 像素原墨与疑笔局部，邻接边缘和中线",
            followup=comment.get("unresolved"),
            evidence=[str(f.relative_to(OUT)) for f in [evidence,*proof]],
            status="隔离修订候选" if changed else "保留原稿，仅附局部复核证据")
        stats.update(reviewed=1, changed=int(changed), paths=len(outlines), medians=len(lines),
            targets=len(v["inspected"]), edited_union_moved=int(data.get("union_shift",0)>.01),
            visible_delta=int(any(data["display_delta"])), changed_visible=int(changed and any(data["display_delta"])),
            source_path_changed=int(not same_version), edited_stale=int(changed and not same_version),
            browser_protected=int(row["browser_modified"]))
    write(OUT / "unresolved.json", unresolved)
    write(OUT / "records.json", records)
    summary = read(OUT / "workload.json")
    skips = summary["covered"] + summary["deferred"]
    write(OUT / "summary.json",dict(**stats, unresolved=len(unresolved), records_sha256=sha(OUT/"records.json"), skipped=skips))
    progress([k for k,v in records.items() if v["changed"]],done=len(records),total=len(records),changed=stats["changed"],
             skipped=skips,state="done",stage="内缘复核交稿")


if __name__ == "__main__":
    publish()
