"""Inspect uncertain contacts in the deposited sources, grouped by visual notes."""
from html import escape
import math
import argparse

from draft_shapes import ROOT, BOOK, OUT, read, write, digest
from draft_draw import to_png, PALETTE
from engine.outlines import parse, shape
from shapely.ops import unary_union


def render(revised=False):
    versions=read(OUT/"queue.json")
    todo=read(OUT/"focus.json")
    hits=read(OUT/"alternatives.json") if revised else {}
    for page,(key,ids) in enumerate(todo.items(),1):
        record=versions[key]
        path=(ROOT/record["file"]).resolve()
        if not path.is_relative_to(ROOT) or "repairs" in path.parts:
            raise ValueError("outside reading queue")
        assert digest(path.read_bytes())==record["source_glyph_sha256"]
        if revised:
            if key not in hits:
                continue
            row,=hits[key]
            assert record["source_glyph_sha256"]==row["source_glyph_sha256"]
            path=(OUT/row["file"]).resolve()
            if not path.is_relative_to(OUT) or "repairs" in path.parts:
                raise ValueError("outside proposal directory")
            assert digest(path.read_bytes())==row["glyph_sha256"]
        g=read(path)
        native=escape(read(BOOK/f"data/font-inputs/{ord(key):x}.json")["path"])
        selected=[escape(g["strokes"][num-1]) for num in ids]
        box=unary_union([shape(parse(p)) for p in selected]).bounds
        x0,y0,x1,y1=box
        cx,cy=(x1+x0)/2,(y1+y0)/2
        size=495
        zoom=min(2.8,455/max(x1-x0,y1-y0))
        mixed="".join(f'<path d="{p}" fill="{PALETTE[i]}" opacity=".78" fill-rule="evenodd"/>' for i,p in enumerate(selected))
        raw=f'<path d="{native}" fill="#203546" fill-rule="evenodd"/>'
        panes=[("原字",raw),("交叠",mixed)]
        for p,num in zip(selected,ids):
            median=g["medians"][num-1]
            coords=" ".join(f"{x},{y}" for x,y in median)
            panes.append((str(num),f'<path d="{p}" fill="#17354b" fill-rule="evenodd"/><polyline stroke="#f26c12" fill="none" stroke-width="2.8" points="{coords}"/>'))
        body=[]
        for j,(label,mask) in enumerate(panes):
            body.append(f'<svg x="{j%3*size}" y="{j//3*size}" width="{size-3}" height="{size-3}" viewBox="0 0 {size} {size}">'
                        f'<rect width="{size}" height="{size}" fill="#fdfcf9"/>'
                        f'<g transform="translate(247 247) scale({zoom} {-zoom}) translate({-cx} {-cy})">'
                        f'<path d="{native}" fill="#e9e5de"/>{mask}</g>'
                        f'<text x="6" y="22" fill="#902e21" font-size="20" font-weight="bold">{key} {label}</text></svg>')
        filename=("revised" if revised else "focus")+str(page)
        to_png(str(OUT/"plates"/filename),body,size*3,size*math.ceil(len(panes)/3))


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument('--revised',action='store_true')
    render(cli.parse_args().revised)
