"""Draw local views of proposed editing sites. No inference or verdicts."""
from html import escape
import json
import math
from pathlib import Path

from draft_junctions import BOOK, ROOT, digest, write
from draft_draw import to_png


def cell(num, key, event, glyph, raw, x, y):
    src, dst = event["source"]-1, event["target"]-1
    tx,ty = event.get("tip",event["bounds"][:2])
    a,b,c,d = event["bounds"]
    midx,midy = (a+c)/2,(b+d)/2
    first, second = escape(glyph["strokes"][src]), escape(glyph["strokes"][dst])
    title = escape(f'{num}  {key}  {src+1} / {dst+1}  {event["kind"]}')
    blue, red = '#184768', '#c33a16'
    marks = (f'<circle cx="{tx}" cy="{ty}" r="48" fill="none" stroke="#bd3621" stroke-width="8"/>')
    panes = []
    for i, stroke in enumerate((raw,first,second)):
        bow = marks if i==0 else ""
        panes.append(f'<g transform="translate({i*101} 110) scale(.09765625 -.09765625)">'
                     f'<path d="{raw}" fill="#e6e3df" fill-rule="evenodd"/>'
                     f'<path d="{stroke}" fill="{blue if i!=2 else red}" fill-rule="evenodd"/>{bow}</g>')
    # Faint overlap in the loupe keeps ownership of a shared patch visible.
    panes.append(f'<svg x="305" y="1" width="126" height="126" viewBox="0 0 126 126">'
                 f'<rect width="126" height="126" fill="#f0f5f7"/>'
                 f'<g transform="translate(63 63) scale(.55 -.55) translate({-midx} {-midy})">'
                 f'<path d="{raw}" fill="#deded8" fill-rule="evenodd"/>'
                 f'<path d="{second}" fill="{red}" fill-rule="evenodd" opacity=".82"/>'
                 f'<path d="{first}" fill="{blue}" fill-rule="evenodd" opacity=".89"/>'
                 f'<circle cx="{tx}" cy="{ty}" r="8" stroke="#fdc021" stroke-width="3" fill="none"/>'
                 f'</g></svg>')
    return (f'<g transform="translate({x} {y})"><rect width="432" height="128" fill="#fbfbfa"/>'
            f'<text x="5" y="15" font-size="14" font-weight="bold" fill="#193343">{title}</text>'
            + "".join(panes)+"</g>")


def render():
    out=BOOK/"junctions"
    manifest=json.loads((BOOK/"manifest.json").read_bytes())
    candidates=json.loads((out/"candidates.json").read_bytes())
    work=[]
    for key,row in candidates.items():
        file=Path(manifest[key]).resolve()
        if not file.is_relative_to(ROOT) or "repairs" in file.parts:
            continue
        source=file.read_bytes()
        if digest(source)!=row["glyph_sha256"]:
            continue
        native=escape(json.loads((BOOK/f"data/font-inputs/{ord(key):x}.json").read_bytes())["path"])
        for ev in row["events"]:
            work.append((key,ev,json.loads(source),native))
    plate=out/"plates"
    plate.mkdir(exist_ok=True)
    index={}
    for start in range(0,len(work),32):
        body=[]
        for n,(key,ev,g,raw) in enumerate(work[start:start+32]):
            num=start+n+1
            index[num]=dict(key=key,source_sha256=candidates[key]["glyph_sha256"],event=ev)
            body.append(cell(num,key,ev,g,raw,n%4*434,n//4*130))
        to_png(str(plate/f"plate{start//32+1}"),body,1736,math.ceil(len(body)/4)*130)
    write(plate/"index.json",index)


if __name__=="__main__":
    render()
