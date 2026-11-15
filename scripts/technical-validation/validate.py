#!/usr/bin/env python3
"""Prepare 128 reproducible samples and a standalone browser experiment."""
import csv
import hashlib
import json
import random
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
FONT = ROOT / 'vendor/wenjin/ttf/WenJinMinchoP0-Regular.ttf'


def prepare():
    with (ROOT / 'vendor/tsv/汉字笔顺表_通用规范汉字8105.tsv').open(encoding='utf-8-sig') as stream:
        rows = list(csv.DictReader(stream, delimiter='\t'))
    chars = [r['汉字'] for r in rows]
    medians = {f.stem: json.loads(f.read_text(encoding='utf-8'))['medians']
               for f in (ROOT / 'vendor/makemeahanzi-medians').glob('*.json')}
    assert len(chars) == len(set(chars)) == 8105
    rng = random.Random(20261115)
    mismatches = {r['汉字'] for r in rows if r['汉字'] in medians
                  and len(medians[r['汉字']]) != int(r['笔画数'])}
    missing = set(rng.sample([c for c in chars if c not in medians], 10))
    non_bmp = {c for c in chars if ord(c) > 0xffff and c in medians}
    non_bmp.update(rng.sample([c for c in chars if ord(c) > 0xffff and c not in medians], 10 - len(non_bmp)))
    focus = set('一十口日木本永女我必成心戈水之森赢警藏鬣') & set(medians)
    selected = mismatches | missing | non_bmp | focus
    selected.update(rng.sample([c for c in chars if c not in selected], 128 - len(selected)))
    font = TTFont(FONT)
    glyphs, cmap = font.getGlyphSet(), font.getBestCmap()
    scale = 1024 / font['head'].unitsPerEm
    samples = []
    for row in rows:
        c = row['汉字']
        if c not in selected:
            continue
        pen = SVGPathPen(glyphs)
        glyphs[cmap[ord(c)]].draw(TransformPen(pen, (scale, 0, 0, scale, 0, 0)))
        samples.append({'char': c, 'tier': row['级别'], 'count': int(row['笔画数']),
                        'sequence': row['笔顺码（1横2竖3撇4点/捺5折）'],
                        'outline': pen.getCommands(), 'medians': medians.get(c),
                        'tags': [name for name, group in [('count_mismatch', mismatches),
                                 ('missing', missing), ('non_bmp', non_bmp), ('focus', focus)] if c in group]})
    result = {'seed': 20261115, 'font_sha256': hashlib.sha256(FONT.read_bytes()).hexdigest(),
              'units_per_em': font['head'].unitsPerEm,
              'coordinate_system': 'x right, y up; viewBox 0 -124 1024 1024; baseline screen y=900',
              'sample_method': 'all count mismatches + 10 missing + all 7 non-BMP with medians + 3 missing non-BMP + focus + seeded random fill; GSC order; not representative',
              'samples': samples}
    font.close()
    encoded = json.dumps(result, ensure_ascii=False, separators=(',', ':'))
    (HERE / 'samples.json').write_text(encoded, encoding='utf-8')
    page = (HERE / 'index.html').read_text(encoding='utf-8')
    script = (HERE / 'geometry.js').read_text(encoding='utf-8').split('\nexport {')[0] + '\n'
    script += (HERE / 'experiment.js').read_text(encoding='utf-8').split('\n', 1)[1]
    embedded = '<script id="sampleData" type="application/json">' + encoded.replace('</', '<\\/') + '</script>'
    page = page.replace('<script type="module" src="experiment.js"></script>', embedded + '<script type="module">' + script + '</script>')
    (HERE / 'preview.html').write_text(page, encoding='utf-8')
    return result


if __name__ == '__main__':
    data = prepare()
    print(f"Prepared {len(data['samples'])} samples")
    print(f'Open {HERE / "preview.html"}')
