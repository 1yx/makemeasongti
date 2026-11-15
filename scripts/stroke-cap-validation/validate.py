#!/usr/bin/env python3
"""Build a four-character cap-restoration experiment from local inputs."""
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
BASE = HERE.parent / 'technical-validation'
ALIGN = HERE.parent / 'alignment-validation'

if __name__ == '__main__':
    data = json.loads((BASE / 'samples.json').read_text(encoding='utf-8'))
    cases = []
    for char in '珌𫘜十木':
        sample = next(s for s in data['samples'] if s['char'] == char)
        file = HERE / 'inputs' / f'{char}.json'
        if char in '珌𫘜':
            if not file.exists():
                print(f'Pending manual input: {file}')
                continue
            sample = {**sample, 'input_glyph': json.loads(file.read_text(encoding='utf-8')),
                      'input_sha256': hashlib.sha256(file.read_bytes()).hexdigest()}
        cases.append(sample)
    data = {**data, 'samples': cases}
    (HERE / 'samples.json').write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    geometry = (BASE / 'geometry.js').read_text(encoding='utf-8').split('\nexport {')[0]
    alignment = (ALIGN / 'alignment.js').read_text(encoding='utf-8').split('\n', 1)[1].split('\nexport {')[0]
    caps = (HERE / 'caps.js').read_text(encoding='utf-8').split('\n', 1)[1].split('\nexport {')[0]
    experiment = '\n'.join(line for line in (HERE / 'experiment.js').read_text(encoding='utf-8').splitlines() if not line.startswith('import '))
    page = (HERE / 'index.html').read_text(encoding='utf-8')
    embedded = '<script id="sampleData" type="application/json">' + json.dumps(data, ensure_ascii=False).replace('</', '<\\/') + '</script>'
    page = page.replace('<script type="module" src="experiment.js"></script>', embedded + '<script type="module">' + '\n'.join([geometry, alignment, caps, experiment]) + '</script>')
    (HERE / 'preview.html').write_text(page, encoding='utf-8')
    print(f'Prepared {len(cases)} cases; open {HERE / "preview.html"}')
