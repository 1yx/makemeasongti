"""Independent original/overlap/individual stroke views for ownership review."""
from html import escape
import math

from draft_ownership import ROOT, BOOK, OUT, digest, read, write, status
from draft_draw import PALETTE,to_png
from engine.outlines import parse,shape


def overview(k, glyph, raw, index):
    x,y = (index%4)*385,(index//4)*262
    parts = [f'<g transform="translate({x} {y})"><rect width="383" height="260" fill="#fcfbfa"/>',
        f'<text x="10" y="20" font-size="19" font-weight="bold">{escape(k)} · {len(glyph["strokes"])}</text>',
        f'<g transform="translate(7 109) scale(.09765625 -.09765625)"><path d="{raw}" fill="#152636" fill-rule="evenodd"/></g>']
    layer=[]
    numbers=[]
    strokes=[]
    for i,(path,line) in enumerate(zip(glyph["strokes"],glyph["medians"],strict=True)):
        color = PALETTE[i%len(PALETTE)]
        d = escape(path)
        layer.append(f'<path d="{d}" fill="{color}" fill-rule="evenodd" fill-opacity=".8" stroke="#fff" stroke-width="1.9"/>')
        stroke=shape(parse(path))
        if not stroke.is_empty:
            p=stroke.representative_point()
            numbers.append(f'<text x="{118+p.x*.249}" y="{228-p.y*.249+5}" font-size="14" font-weight="bold" fill="#112737" text-anchor="middle" paint-order="stroke" stroke="white" stroke-width="3">{i+1}</text>')
        pts=" ".join(f"{x},{y}" for x,y in line)
        strokes.append(f'<polyline points="{pts}" fill="none" stroke="{color}" stroke-width="13"/>')
    parts.append(f'<g transform="translate(4 235) scale(.108 -.108)"><path d="{raw}" fill="#e3e1de"/>{"".join(strokes)}</g>')
    parts.append(f'<g transform="translate(118 228) scale(.249 -.249)"><path d="{raw}" fill="#263c51"/>{"".join(layer)}</g>')
    return "".join(parts+numbers+["</g>"])


def individual(k,glyph,raw,names,start):
    rows=[]
    for j,(path,line) in enumerate(zip(glyph["strokes"],glyph["medians"],strict=True)):
        x,y = (j%16)*105, start + (j//16)*116
        d=escape(path)
        name=escape(names[j][0])
        trace=" ".join(f"{x},{y}" for x,y in line)
        rows.append(f'<g transform="translate({x} {y})"><rect width="104" height="115" fill="#faf9f7"/>'
            f'<text x="4" y="12" font-size="12" font-weight="bold" fill="#15364d">{escape(k)}{j+1}{name}</text>'
            f'<g transform="translate(2 102) scale(.09765625 -.09765625)">'
            f'<path d="{raw}" fill="#e9e6e2"/><path d="{d}" fill="#113244" fill-rule="evenodd"/>'
            f'<polyline points="{trace}" stroke="#fee191" stroke-width="8" fill="none"/>'
            f'<circle cx="{line[0][0]}" cy="{line[0][1]}" r="14" fill="#d33326"/>'
            f'<circle cx="{line[-1][0]}" cy="{line[-1][1]}" r="14" fill="#0897c5"/></g></g>')
    return "".join(rows),116*math.ceil(len(rows)/16)


def render():
    seq=read(BOOK/"data/catalog.json")["characters"]
    queue=read(OUT/"queue.json")
    overlap=read(OUT/"overlap.json")
    todo=[k for k,v in queue.items() if not v["deferred"]]
    todo.sort(key=lambda k: ("中线漏段" in overlap.get(k,[]), "order" in overlap.get(k,[])))
    plate=OUT/"plates"
    plate.mkdir(parents=True,exist_ok=True)
    versions={}
    for start in range(0,len(todo),16):
        group=todo[start:start+16]
        full=[]
        for k in group:
            f=(ROOT/queue[k]["file"]).resolve()
            if not f.is_relative_to(ROOT) or "repairs" in f.parts:
                raise ValueError("outside selected queue")
            raw=f.read_bytes()
            glyph=read(f)
            assert glyph["char"]==k and len(glyph["strokes"])==len(seq[k]["sequence"])
            font_file=BOOK/f"data/font-inputs/{ord(k):x}.json"
            original=escape(read(font_file)["path"])
            full.append((k,glyph,original))
            versions[k]=dict(source_glyph_sha256=digest(raw),original_sha256=digest(font_file.read_bytes()),
                file=queue[k]["file"],sheet=f"overview{start//16+1}.png",tile=len(full),
                stroke_count=len(glyph["strokes"]))
        overview_name=plate/f"overview{start//16+1}"
        to_png(str(overview_name),[overview(k,g,ink,n) for n,(k,g,ink) in enumerate(full)],1540,262*math.ceil(len(full)/4))
        for off in range(0,len(full),8):
            title=f"parts{(start+off)//8+1}"
            height=0
            body=[]
            for k,glyph,ink in full[off:off+8]:
                item,advance=individual(k,glyph,ink,seq[k]["sequence"],height)
                versions[k]["parts"]=title+".png"
                body.append(item)
                height+=advance
            to_png(str(plate/title),body,1680,height)
        write(plate/"index.json",versions)


if __name__=="__main__":
    render()
