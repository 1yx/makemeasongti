#!/usr/bin/env python3
"""Build the production catalog, or extract a WenJin glyph on demand."""
import argparse
import csv
import hashlib
import json
import os
import re
import runpy
import sys
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'app' / 'lib'))
from repertoire import Repertoire


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + f'.{os.getpid()}.tmp')
    temp.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')))
    temp.replace(path)


def catalog():
    packed = (ROOT / 'vendor/hanzi-chai-repertoire/repertoire.json.deflate').read_bytes()
    repertoire = Repertoire(packed)
    classifier_text = (ROOT / 'vendor/hanzi-chai/packages/hanzi-chai/src/classifier.ts').read_text()
    block = re.search(r'const 默认分类器 = \{(.*?)\n\};', classifier_text, re.S).group(1)
    classifier = dict(re.findall(r'^\s*(\S+):\s*([1-5]),', block, re.M))
    with (ROOT / 'vendor/tsv/汉字笔顺表_通用规范汉字8105.tsv').open(encoding='utf-8-sig') as stream:
        tsv = {row['汉字']: row for row in csv.DictReader(stream, delimiter='\t')}
    code_key = next(k for k in tsv['一'] if k.startswith('笔顺码'))
    targets = {}
    for tier in (1, 2, 3):
        for line in (ROOT / f'vendor/gsc/gsc_tier_{tier}.txt').read_text().splitlines():
            if line.strip():
                targets[line.split()[-1]] = tier
    assert len(targets) == 8105
    # Retain the explicit non-GSC regression characters without enlarging the GSC target set.
    pilot = json.loads((ROOT / 'scripts/radical-transfer-validation/inputs.json').read_text())
    for row in pilot['targets']:
        targets.setdefault(row['char'], 0)
    @lru_cache(None)
    def components(char):
        # A source dependency is not necessarily a contained component (王 cites 三 but replaces all strokes).
        _, model = repertoire.selected(char)
        children = model.get('operandList', [])
        if model['type'] == 'identity':
            children = [model['source']]
        elif model['type'] == 'derived_component':
            references = {s['index'] for s in model['strokes'] if s['feature'] == 'reference'}
            children = [model['source']] if references == set(range(len(repertoire.expand(model['source'])))) else []
        return frozenset([char]).union(*(components(child) for child in children))
    characters, inverted, used = {}, {}, set()
    for char, tier in targets.items():
        sequence = repertoire.expand(char)
        code = ''.join(classifier[s[0]] for s in sequence)
        if tier and code != tsv[char][code_key]:
            raise ValueError(f'Unresolved TSV mismatch: {char}')
        dependencies = sorted(repertoire.closure(char))
        used.update(dependencies)
        members = sorted(components(char))
        characters[char] = {'char': char, 'tier': tier, 'count': len(sequence), 'code': code,
                            'sequence': sequence, 'components': members, 'dependencies': dependencies}
        for component in members:
            inverted.setdefault(component, []).append(char)
    models = {char: {'glyph_index': repertoire.selected(char)[0], 'glyph': repertoire.selected(char)[1],
                     'name': repertoire.db[char].get('name')} for char in sorted(used)}
    data = {'schema': 2, 'source': {'url': 'https://chaifen.app/data/0.4.0/repertoire.json.deflate',
             'sha256': hashlib.sha256(packed).hexdigest(), 'classifier_sha256': hashlib.sha256(classifier_text.encode()).hexdigest()},
            'gsc_count': 8105, 'characters': characters, 'models': models, 'inverted': inverted,
            'fallbacks': repertoire.fallback_tags, 'skipped_references': repertoire.skipped_references}
    template = {'char': '必', 'review': 'reviewed_pass', 'source': pilot['source'],
                'native': [next(r for r in pilot['targets'] if r['char'] == '珌')['contours'][i] for i in pilot['source']['native_contour_indices']]}
    accepted = ROOT / 'data/reviewed/珌.json'
    if hashlib.sha256(accepted.read_bytes()).hexdigest() != pilot['source']['template_sha256']:
        raise ValueError('Accepted 珌 template changed; regenerate and review the transfer input')
    template_file = ROOT / 'data/components/必.json'
    if template_file.exists() and json.loads(template_file.read_text()) != template:
        raise ValueError('Existing 必 template differs; preserve it before updating')
    write(template_file, template)
    write(ROOT / 'data/catalog.json', data)
    print(json.dumps({'gsc': 8105, 'with_regressions': len(characters), 'models': len(models), 'components': len(inverted)}))


def glyph(char):
    if len(char) != 1 or not 0 <= ord(char) <= 0x10ffff or 0xd800 <= ord(char) <= 0xdfff:
        raise ValueError('Expected one Unicode scalar')
    from fontTools.ttLib import TTFont
    from fontTools.pens.transformPen import TransformPen
    NormalPen = runpy.run_path(str(ROOT / 'scripts/upstream-vector-validation/prepare.py'))['NormalPen']

    class ContourPen(NormalPen):
        def __init__(self, glyphs):
            super().__init__(glyphs)
            self.contours = []

        def _closePath(self):
            super()._closePath()
            self.contours.append(' '.join(self.terms))
            self.terms = []

    for path in sorted((ROOT / 'vendor/wenjin/ttf').glob('*.ttf')):
        font = TTFont(path)
        cmap = font.getBestCmap()
        if ord(char) not in cmap:
            font.close()
            continue
        glyphs = font.getGlyphSet()
        pen = ContourPen(glyphs)
        scale = 1024 / font['head'].unitsPerEm
        glyphs[cmap[ord(char)]].draw(TransformPen(pen, (scale, 0, 0, scale, 0, 0)))
        outline = ' '.join(pen.contours + ['Z'])
        data = {'char': char, 'font': 'WenJin', 'font_file': path.name,
                'font_sha256': hashlib.sha256(path.read_bytes()).hexdigest(),
                'path': outline, 'contours': [p + ' Z' for p in pen.contours],
                'hash': hashlib.sha256(outline.encode()).hexdigest()}
        font.close()
        write(ROOT / f'data/font-inputs/{ord(char):x}.json', data)
        print(json.dumps(data, ensure_ascii=False))
        return
    raise ValueError(f'No WenJin glyph for {char}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--char')
    args = parser.parse_args()
    if args.char:
        glyph(args.char)
    else:
        catalog()
