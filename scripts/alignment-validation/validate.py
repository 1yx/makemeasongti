#!/usr/bin/env python3
"""Reuse the original sample set and geometry code to build a standalone comparison."""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
BASE = HERE.parent / 'technical-validation'

if __name__ == '__main__':
    samples = json.loads((BASE / 'samples.json').read_text(encoding='utf-8'))
    assert len(samples['samples']) == 128
    geometry = (BASE / 'geometry.js').read_text(encoding='utf-8').split('\nexport {')[0]
    alignment = (HERE / 'alignment.js').read_text(encoding='utf-8').split('\n', 1)[1].split('\nexport {')[0]
    experiment = '\n'.join(line for line in (HERE / 'experiment.js').read_text(encoding='utf-8').splitlines() if not line.startswith('import '))
    code = geometry + '\n' + alignment + '\n' + experiment
    encoded = json.dumps(samples, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')
    page = (HERE / 'index.html').read_text(encoding='utf-8').replace(
        '<script type="module" src="experiment.js"></script>',
        '<script id="sampleData" type="application/json">' + encoded + '</script><script type="module">' + code + '</script>')
    (HERE / 'preview.html').write_text(page, encoding='utf-8')
    print(f'Open {HERE / "preview.html"}')
