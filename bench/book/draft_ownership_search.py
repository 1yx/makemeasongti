"""Create isolated ownership alternatives from geometry, with immutable references."""
from draft_ownership import ROOT, BOOK, OUT, read, write, digest
from draft_ownership_geometry import generate, pairs
from draft_ownership_plates import individual
from draft_draw import to_png
from html import escape


def source(key,record):
    f=(ROOT/record["file"]).resolve()
    if not f.is_relative_to(ROOT) or "repairs" in f.parts:
        raise ValueError("outside queue")
    if digest(f.read_bytes())!=record["source_glyph_sha256"]:
        return None
    return read(f)


def scan():
    versions=read(OUT/"plates/index.json")
    seq=read(BOOK/"data/catalog.json")["characters"]
    hits={}
    stale=[]
    seen=0
    for k,record in versions.items():
        glyph=source(k,record)
        if glyph is None:
            stale.append(k)
            continue
        seen+=1
        names=seq[k]["sequence"]
        for n,(event,fixed) in enumerate(generate(glyph,[q[0] for q in names]),1):
            file=OUT/"alternatives"/(f"u{ord(k):x}-{n}.json")
            write(file,fixed)
            hits.setdefault(k,[]).append(dict(kind=event.name,strokes=[event.giver+1,event.taker+1],
                area_px=round(event.chip.area*(100/1024)**2,3),
                file=str(file.relative_to(OUT)),glyph_sha256=digest(file.read_bytes()),
                source_glyph_sha256=record["source_glyph_sha256"]))
    write(OUT/"proposals.json",hits)
    write(OUT/"scan.json",dict(stale=stale,seen=seen,proposals=len(hits)))


if __name__=="__main__":
    scan()
