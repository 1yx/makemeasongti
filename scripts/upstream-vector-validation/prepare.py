#!/usr/bin/env python3
"""Extract native WenJin quadratic outlines in makemeahanzi-tool's path format."""
import json
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.pens.basePen import BasePen
from fontTools.pens.transformPen import TransformPen

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


class NormalPen(BasePen):
    def __init__(self, glyphs):
        super().__init__(glyphs)
        self.terms = []

    def emit(self, command, *points):
        self.terms.append(command)
        for p in points:
            self.terms.extend(str(round(v, 6)) for v in p)

    def _moveTo(self, p):
        self.start = p
        self.emit('M', p)

    def _lineTo(self, p):
        self.emit('L', p)

    def _qCurveToOne(self, control, end):
        self.emit('Q', control, end)

    def _curveToOne(self, *points):
        raise ValueError('Expected quadratic TrueType outlines')

    def _closePath(self):
        if self._getCurrentPoint() != self.start:
            self.emit('L', self.start)


if __name__ == '__main__':
    font = TTFont(ROOT / 'vendor/wenjin/ttf/WenJinMinchoP0-Regular.ttf')
    glyphs, cmap = font.getGlyphSet(), font.getBestCmap()
    samples = json.loads((ROOT / 'scripts/technical-validation/samples.json').read_text())['samples']
    cases = []
    for char in '珌𫘜十木':
        pen = NormalPen(glyphs)
        scale = 1024 / font['head'].unitsPerEm
        glyphs[cmap[ord(char)]].draw(TransformPen(pen, (scale, 0, 0, scale, 0, 0)))
        s = next(s for s in samples if s['char'] == char)
        cases.append({'font': 'WenJin', 'char': char, 'expected_count': s['count'], 'path': ' '.join(pen.terms + ['Z'])})
    control = TTFont(ROOT / 'vendor/makemeahanzi-tool/public/arphic/gkai00mp.ttf')
    control_glyphs, control_cmap = control.getGlyphSet(), control.getBestCmap()
    for char, count in [('十', 2), ('木', 4)]:
        pen = NormalPen(control_glyphs)
        control_glyphs[control_cmap[ord(char)]].draw(pen)
        cases.append({'font': 'Arphic control', 'char': char, 'expected_count': count, 'path': ' '.join(pen.terms + ['Z'])})
    (HERE / 'inputs.json').write_text(json.dumps(cases, ensure_ascii=False, indent=2))
    print('Prepared 4 WenJin outlines + 2 original-font controls (no rasterization, no input medians)')
