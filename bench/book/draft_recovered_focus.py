"""逐笔对照申请中的笔号，使用实际落盘成稿坐标。"""
from html import escape
from pathlib import Path
import json

from draft_draw import to_png
from draft_edit import OUT


def image(path='pass0'):
    if OUT.name != 'recovered_review':
        raise ValueError('recovered_review only')
    focus = json.loads((OUT/'focus.json').read_text())
    boxes = []
    for key, ids in focus.items():
        glyph = json.loads((OUT/path/'glyphs'/f'{key}.json').read_text())
        bg = ''.join(f'<path fill="#d6d2cf" d="{escape(d)}"/>' for d in glyph['strokes'])
        for num in ids:
            d = escape(glyph['strokes'][num-1])
            m = ' '.join(f'{x},{y}' for x,y in glyph['medians'][num-1])
            boxes.append(f'{bg}<path fill="#1f384c" d="{d}"/><polyline points="{m}" stroke="#ff7143" stroke-width="3" fill="none"/>')
    for page in range(0,len(boxes),4):
        body = ['<rect fill="white" width="2170" height="2170"/>']
        for i, box in enumerate(boxes[page:page+4]):
            body.append(f'<g transform="translate({(i%2)*1085+45} {(i//2)*1085+46})"><g transform="translate(0 900) scale(1 -1)">{box}</g>')
            for n in range(0,1040,20):
                c = '#2b7688' if n%100 == 0 else '#aec1ca'
                body.append(f'<path d="M {n},0 v 1024 M0,{n} h1024" fill="none" stroke="{c}" opacity=".45"/>')
                if n%100==0:
                    body.append(f'<g font-size="16"><text x="{n}" y="-8">{n}</text><text x="-36" y="{n+4}">{900-n}</text></g>')
            body.append('</g>')
        to_png(f'focus-{path or "edited"}-{page//4+1}',body,2170,2170)


if __name__ == '__main__':
    image()
