"""Locate superseding parent revisions and re-propose on untouched contours."""
from pathlib import Path
from draft_shapes2 import BOOK, OUT, ROOT, read, write, digest
from draft_shapes_plates import load_source
from draft_shapes2_seams import generate
from draft_shapes2_geometry import generate as first
from draft_shapes2_compare import part
from draft_shapes2_corners import to_png
from bench.book.current import downstream
from shapely.ops import unary_union
from engine.outlines import shape,parse


def latest(queue):
    manifest=read(BOOK/"manifest.json")
    current={k:Path(manifest[k]).resolve() for k in queue}
    current={k:p for k,p in current.items() if p.is_relative_to(ROOT) and "repairs" not in p.parts}
    conflicts=downstream(BOOK,current)
    return {k:p for k,p in current.items() if k not in conflicts and p.is_relative_to(ROOT)
            and "repairs" not in p.parts}


def run():
    queue=read(OUT/"queue.json")
    revisions=latest(queue)
    roles=read(BOOK/"data/catalog.json")["characters"]
    focus=read(OUT/"focus.json")
    sources={}
    proposals={}
    cells=[]
    pages={}
    for k,row in queue.items():
        if k not in revisions:
            continue
        path=revisions[k]
        sha=digest(path.read_bytes())
        if sha==row["source_glyph_sha256"]:
            continue
        old=load_source(k,row)
        source=dict(row,file=str(path.relative_to(ROOT)),
                    source_file_group=path.parents[1].name,source_glyph_sha256=sha)
        current=load_source(k,source)
        delta={j for kind in ("strokes","medians") for j,(v,w) in
               enumerate(zip(old[kind],current[kind])) if v!=w}
        sources[k]=dict(source,concurrent_changes=sorted(i+1 for i in delta))
        active={i-1 for i in focus.get(k,row["affected"])}
        labels=[v[0] for v in roles[k]["sequence"]]
        entries=[]
        for fn in (first,generate):
            for events,g in fn(current,labels):
                disjoint=[s for s in events if not {s.owner,s.neighbor}&delta
                          and {s.owner,s.neighbor}&active]
                involved={v for s in disjoint for v in (s.owner,s.neighbor)}
                if not involved or not involved&active:
                    continue
                # Only independent pairs may be ported. A proposal that also
                # acts on a newer edge is retained outside the revision tree.
                others={v for s in events if s not in disjoint for v in (s.owner,s.neighbor)}
                if others&involved:
                    continue
                alt=dict(current)
                for kind in ("strokes","medians"):
                    alt[kind]=[u if i in involved else v for i,(u,v) in enumerate(zip(g[kind],current[kind]))]
                file=OUT/f"rebased/u{ord(k):x}.json"
                write(file,alt)
                proposals[k]=[dict(file=str(file.relative_to(OUT)),
                    glyph_sha256=digest(file.read_bytes()),strokes=sorted(i+1 for i in involved),
                    sites=[dict(kind=e.kind,owner=e.owner+1,neighbor=e.neighbor+1,measures=e.evidence)
                        for e in disjoint],source_glyph_sha256=sha)]
                entries.extend((current,alt,s.owner,s.neighbor,s.evidence["center"],
                    max(145,2*s.evidence["length"]))for s in disjoint)
                break
            if k in proposals:break
        pair=sorted(active&delta)
        if len(pair)<2:
            pair=sorted(active)
        if len(pair)>=2:
            a,b=pair[0],pair[-1]
            aa,bb=[shape(parse(old["strokes"][x])) for x in (a,b)]
            c=aa.intersection(bb.buffer(.9))
            mid=(aa.centroid if c.is_empty else c.centroid)
            entries.append((old,current,a,b,list(mid.coords[0]),185.))
        raw=read(BOOK/f"data/font-inputs/{ord(k):x}.json")["path"]
        for g,proposal,i,j,center,extent in entries:
            slot=len(cells)
            cells.append(part(raw,g,proposal,i,j,center,extent,(slot%2)*858,
                            (slot//2)*164,f"{k} {i+1}/{j+1}"))
            pages.setdefault(k,[]).append(dict(sheet="rebased.png",slot=slot+1,indices=[i+1,j+1]))
    if cells:
        to_png(str(OUT/"plates/rebased"),cells,1716,164*((len(cells)+1)//2))
    write(OUT/"superseded.json",sources)
    write(OUT/"rebased.json",proposals)
    write(OUT/"plates/rebased.json",pages)


if __name__=="__main__":
    run()
