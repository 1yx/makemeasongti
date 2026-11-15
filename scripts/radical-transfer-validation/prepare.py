#!/usr/bin/env python3
"""Prepare native WenJin outlines for the 31 requested 必 components."""
import hashlib
import json
import runpy
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.pens.transformPen import TransformPen

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CHARS = '㧙䀣䎵䏟䖩䛑䟤䩛䪐佖咇妼怭柲珌祕袐鉍飶馝駜鮅𢁽𤇩𥑖𥹅𦣥𨠔𨸼𩨲𪏺'
NormalPen = runpy.run_path(str(HERE.parent / 'upstream-vector-validation/prepare.py'))['NormalPen']


class ContourPen(NormalPen):
    def __init__(self, glyphs):
        super().__init__(glyphs)
        self.contours = []

    def _closePath(self):
        super()._closePath()
        self.contours.append(' '.join(self.terms + ['Z']))
        self.terms = []


def prepare():
    assert len(CHARS) == len(set(CHARS)) == 31
    fonts = [(p, TTFont(p)) for p in sorted((ROOT / 'vendor/wenjin/ttf').glob('*.ttf'))]
    rows = []
    for char in CHARS:
        found = next(((p, f) for p, f in fonts if ord(char) in f.getBestCmap()), None)
        if not found:
            rows.append({'char': char, 'status': 'missing_font'})
            continue
        path, font = found
        glyphs = font.getGlyphSet()
        pen = ContourPen(glyphs)
        scale = 1024 / font['head'].unitsPerEm
        glyphs[font.getBestCmap()[ord(char)]].draw(TransformPen(pen, (scale, 0, 0, scale, 0, 0)))
        rows.append({'char': char, 'font': path.name, 'font_sha256': hashlib.sha256(path.read_bytes()).hexdigest(),
                     'contours': pen.contours})
    template_path = ROOT / 'data/reviewed/珌.json'
    template = json.loads(template_path.read_text())
    saved = json.loads((ROOT / 'data/bridges/wenjin-73cc.json').read_text())
    payload = {'size': 1024, 'source': {'char': '珌', 'template_sha256': hashlib.sha256(template_path.read_bytes()).hexdigest(),
               'native_contour_indices': [0, 1, 2, 4], 'strokes': template['strokes'][4:],
               'medians': template['medians'][4:], 'bridges': saved['bridges']}, 'targets': rows}
    (HERE / 'inputs.json').write_text(json.dumps(payload, ensure_ascii=False, indent=2))
    print(f'Prepared {len(rows)} targets, {sum("contours" in r for r in rows)} covered; native 1024 coordinates')


if __name__ == '__main__':
    prepare()
