"""Draw bounded, local before/after contacts without reading any QA geometry."""
from html import escape
import math
from draft_shapes2 import BOOK, ROOT, OUT, read, write, digest
from draft_shapes_plates import load_source
from draft_draw import to_png
from engine.outlines import parse, shape

SIZE=142
COLUMNS=6
ROWS=7


def part(native, original, edited, ix, jx, center, extent, tx,ty, label):
    x,y=center
    scale=min(1.56,124/extent)
    def svgpath(data,colour):
        return f'<path d="{escape(data)}" fill="{colour}" fill-rule="evenodd"/>'
    def glyph(g,i,b):
        m=g["medians"][i]
        p=svgpath(g["strokes"][i],b)
        points=" ".join(f"{a},{c}" for a,c in m)
        return p+f'<polyline points="{points}" stroke="#e58b24" stroke-width="{1.1/scale}" fill="none"/>'
    labels=(label,"交会",f"{ix+1}原",f"{ix+1}拟",f"{jx+1}原",f"{jx+1}拟")
    panels=(svgpath(native,"#182a37"),
        svgpath(edited["strokes"][ix],"#bc4a54")+svgpath(edited["strokes"][jx],"#258385"),
        glyph(original,ix,"#162d3f"),glyph(edited,ix,"#aa404d"),
        glyph(original,jx,"#162d3f"),glyph(edited,jx,"#187d80"))
    parts=[]
    for i,(a,b) in enumerate(zip(labels,panels)):
        parts.append(f'<svg x="{tx+i*SIZE}" y="{ty}" width="{SIZE-1}" height="{SIZE+18}">'
            f'<rect width="{SIZE}" height="{SIZE+18}" fill="#faf9f5"/>'
            f'<g transform="translate(71 86) scale({scale} {-scale}) translate({-x} {-y})">'
            +svgpath(native,"#e5e3e1")+b+'</g>'
            f'<rect width="{SIZE}" height="16" fill="#faf9f5"/>'
            f'<text x="4" y="13" font-size="12" font-weight="bold" fill="#8a382a">{a}</text></svg>')
    return "".join(parts)


def run(incremental=False):
    q=read(OUT/"queue.json")
    v=read(OUT/"alternatives.json")
    previous=read(OUT/"previous.json") if incremental else {}
    entries=[]
    for k,(row,) in v.items():
        if k in previous and previous[k][0]["glyph_sha256"]==row["glyph_sha256"]:
            continue
        seen=[]
        for event in row["sites"]:
            a=event["owner"]-1
            b=event["neighbor"]-1
            center=event["measures"]["center"]
            extent=max(145,2.0*event["measures"]["length"])
            if any({a,b}=={p,w} and math.dist(center,prev)<.22*width for p,w,prev,width in seen):
                continue
            seen.append((a,b,center,extent))
            entries.append((k,a,b,center,extent))
    evidence={}
    for off in range(0,len(entries),ROWS*2):
        sheet=("additional" if incremental else "proposal")+str(off//(ROWS*2)+1)
        cells=[]
        for j,(k,a,b,center,extent) in enumerate(entries[off:off+2*ROWS]):
            orig=load_source(k,q[k])
            p=(OUT/v[k][0]["file"]).resolve()
            if not p.is_relative_to(OUT) or "repairs" in p.parts:
                raise ValueError("outside proposal")
            assert digest(p.read_bytes())==v[k][0]["glyph_sha256"]
            edited=read(p)
            raw=read(BOOK/f"data/font-inputs/{ord(k):x}.json")["path"]
            cells.append(part(raw,orig,edited,a,b,center,extent,(j%2)*858,(j//2)*164,f"{k} {a+1} / {b+1}"))
            evidence.setdefault(k,[]).append(dict(sheet=sheet+".png",slot=j+1,indices=[a+1,b+1]))
        to_png(str(OUT/"plates"/sheet),cells,1716,164*math.ceil(len(cells)/2))
    write(OUT/("plates/additional.json" if incremental else "plates/comparisons.json"), evidence)


if __name__=="__main__":
    run()
    if (OUT/"previous.json").exists():
        run(True)
