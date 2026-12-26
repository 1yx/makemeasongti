"""Write candidate manifests from all contacts in each queued document."""
from draft_shapes2 import BOOK, OUT, ROOT, read, write, digest, progress
from draft_shapes_plates import load_source
from draft_shapes2_geometry import generate


def scan():
    queue=read(OUT/"queue.json")
    catalog=read(BOOK/"data/catalog.json")["characters"]
    output={}
    previous=read(OUT / "alternatives.json") if (OUT/"alternatives.json").exists() else {}
    if previous and not (OUT/"previous.json").exists():
        write(OUT/"previous.json",previous)
    keys=list(queue)
    skipped=len(read(OUT/"deferred.json"))
    for pos,(k,row) in enumerate(queue.items()):
        if pos%15==0:
            progress(keys[pos:pos+8],done=len(keys),total=len(keys),changed=read(BOOK/"agents/drafts.json").get("changed",0),
                stage="试接原墨边缘",skipped=skipped)
        g=load_source(k,row)
        names=[v[0] for v in catalog[k]["sequence"]]
        for no,(events,edited) in enumerate(generate(g,names),1):
            file=OUT/f"comparisons/u{ord(k):x}-{no}.json"
            write(file,edited)
            output.setdefault(k,[]).append(dict(
                file=str(file.relative_to(OUT)), glyph_sha256=digest(file.read_bytes()),
                strokes=sorted({i+1 for e in events for i in (e.owner,e.neighbor)}),
                sites=[dict(kind=e.kind,owner=e.owner+1,neighbor=e.neighbor+1,
                            measures=e.evidence) for e in events],
                source_glyph_sha256=row["source_glyph_sha256"]))
    write(OUT/"alternatives.json",output)
    progress(output,done=len(keys),total=len(keys),changed=read(BOOK/"agents/drafts.json").get("changed",0),stage="逐处比对试稿",skipped=skipped)


if __name__ == "__main__":
    scan()
