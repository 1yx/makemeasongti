#!/usr/bin/env python3
"""Prepare 24 pilot tasks and a timed version of the existing annotation tool."""
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
BASE = HERE.parent / 'technical-validation'
ALIGN = HERE.parent / 'alignment-validation'


def choose(pool, count=8):
    pool = sorted(pool, key=lambda s: (s['count'], ord(s['char'])))
    assert len(pool) >= count
    return [pool[int((i + .5) * len(pool) / count)] for i in range(count)]


if __name__ == '__main__':
    data = json.loads((BASE / 'samples.json').read_text(encoding='utf-8'))
    reports = {x['char']: x for x in json.loads((ALIGN / 'report-1024.json').read_text(encoding='utf-8'))['results']}
    groups = {
        'missing': choose([s for s in data['samples'] if s['medians'] is None]),
        'crossing': choose([s for s in data['samples'] if s['count'] <= 14 and s['char'] != '十'
                           and reports[s['char']].get('overlap', {}).get('crossings')]),
        'complex': choose([s for s in data['samples'] if s['count'] >= 15 and reports[s['char']].get('overlap')]),
    }
    samples = [{**s, 'cost_group': group} for group, pool in groups.items() for s in pool]
    assert len(samples) == len({s['char'] for s in samples}) == 24
    geometry = (BASE / 'geometry.js').read_text(encoding='utf-8').split('\nexport {')[0]
    alignment = (ALIGN / 'alignment.js').read_text(encoding='utf-8').split('\n', 1)[1].split('\nexport {')[0]
    pipeline_hash = hashlib.sha256((geometry + alignment).encode()).hexdigest()
    data.update(samples=samples, pipeline_sha256=pipeline_hash, storage_key='makemeasongti-cost-' + pipeline_hash[:16])
    (HERE / 'samples.json').write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
    experiment = (BASE / 'experiment.js').read_text(encoding='utf-8').split('\n', 1)[1]
    code = geometry + '\n' + alignment + '\n' + experiment + '\n' + (HERE / 'cost.js').read_text(encoding='utf-8')
    panel = (HERE / 'panel.html').read_text(encoding='utf-8')
    page = (BASE / 'index.html').read_text(encoding='utf-8').replace('<title>笔画技术验证</title>', '<title>人工成本验证</title>')
    page = page.replace('<h1>笔画技术验证</h1>', '<h1>人工成本验证</h1>' + panel)
    page = page.replace('最近中心线切分基线。', '自动候选采用边界框对齐与交叉重叠恢复。')
    encoded = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')
    page = page.replace('<script type="module" src="experiment.js"></script>',
                        '<script id="sampleData" type="application/json">' + encoded + '</script><script type="module">' + code + '</script>')
    (HERE / 'preview.html').write_text(page, encoding='utf-8')
    template = {'pipeline_sha256': pipeline_hash, 'measurement_status': 'not_started',
                'records': [{'char': s['char'], 'group': s['cost_group'], 'outcome': 'pending', 'seconds': {},
                             'machine_ms': 0, 'note': '', 'human_confirmed': False, 'revisions': 0}
                            for s in samples]}
    # Never overwrite the operator's exported timing records when regenerating the page.
    if not (HERE / 'records.json').exists():
        (HERE / 'records.json').write_text(json.dumps(template, ensure_ascii=False, indent=2), encoding='utf-8')
    print('Prepared 24 tasks: 8 missing, 8 crossing, 8 complex; no human times measured.')
    print(f'Open {HERE / "preview.html"}')
