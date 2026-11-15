#!/usr/bin/env python3
"""Pre-warm data/font-inputs for every catalog character.

Loads each WenJin TTF once (prepare.py re-opens it per call) and extracts all
characters it covers, honoring the same font-priority order as
scripts/production/prepare.py glyph(): the first sorted font that covers the
character wins. Safe to re-run; existing caches are kept unless --force.
"""
import argparse
import hashlib
import json
import runpy
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'app'))
NormalPen = runpy.run_path(str(ROOT / 'scripts/upstream-vector-validation/prepare.py'))['NormalPen']

from fontTools.ttLib import TTFont
from fontTools.pens.transformPen import TransformPen


class ContourPen(NormalPen):
    def __init__(self, glyphs):
        super().__init__(glyphs)
        self.contours = []

    def _closePath(self):
        super()._closePath()
        self.contours.append(' '.join(self.terms))
        self.terms = []


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--force', action='store_true', help='re-extract even if a cache exists')
    args = parser.parse_args()
    catalog = json.loads((ROOT / 'data/catalog.json').read_text())
    chars = list(catalog['characters'])
    done, missing, extracted = 0, 0, 0
    for path in sorted((ROOT / 'vendor/wenjin/ttf').glob('*.ttf')):
        font = TTFont(path)
        cmap = font.getBestCmap()
        pending = [c for c in chars if ord(c) in cmap]
        if not pending:
            font.close()
            continue
        font_sha = hashlib.sha256(path.read_bytes()).hexdigest()
        glyphs = font.getGlyphSet()
        scale = 1024 / font['head'].unitsPerEm
        for char in pending:
            code = f'{ord(char):x}.json'
            cache = ROOT / 'data/font-inputs' / code
            if cache.exists() and not args.force:
                continue
            pen = ContourPen(glyphs)
            glyphs[cmap[ord(char)]].draw(TransformPen(pen, (scale, 0, 0, scale, 0, 0)))
            outline = ' '.join(pen.contours + ['Z'])
            data = {'char': char, 'font': 'WenJin', 'font_file': path.name,
                    'font_sha256': font_sha, 'path': outline,
                    'contours': [p + ' Z' for p in pen.contours],
                    'hash': hashlib.sha256(outline.encode()).hexdigest()}
            cache.parent.mkdir(parents=True, exist_ok=True)
            tmp = cache.with_name(cache.name + f'.{__import__("os").getpid()}.tmp')
            tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')))
            tmp.replace(cache)
            extracted += 1
        font.close()
        print(f'{path.name}: cumulative extracted {extracted}', flush=True)
    remaining = [c for c in chars if not (ROOT / 'data/font-inputs' / f'{ord(c):x}.json').exists()]
    print(json.dumps({'catalog': len(chars), 'extracted_now': extracted,
                      'missing_after': len(remaining), 'missing_sample': remaining[:10]}))


if __name__ == '__main__':
    main()
