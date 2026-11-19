#!/usr/bin/env python3
"""Summarize exported cost-records.json; defaults to the unmeasured records.json template."""
import json
import statistics
import sys
from pathlib import Path

PHASES = {'medians', 'outline', 'review', 'rework', 'reference'}


def summarize(data):
    samples = json.loads(Path(__file__).with_name('samples.json').read_text(encoding='utf-8'))
    assert data['pipeline_sha256'] == samples['pipeline_sha256'], 'Different pipeline version'
    records = data['records']
    assert len(records) == 24
    for r, s in zip(records, samples['samples']):
        assert r['char'] == s['char'] and r['group'] == s['cost_group']
        assert r['outcome'] in ('pending', 'complete', 'blocked')
        assert isinstance(r['seconds'], dict)
        assert all(k in PHASES and type(v) in (int, float) and 0 <= v < float('inf') for k, v in r['seconds'].items())
        assert type(r['machine_ms']) in (int, float) and 0 <= r['machine_ms'] < float('inf')
        if r['outcome'] == 'complete':
            assert r.get('human_confirmed') and r.get('glyph') and r['seconds'].get('review', 0) > 0
    total = lambda r: sum(r['seconds'].values())
    groups = {}
    for group in ('missing', 'crossing', 'complex'):
        pool = [r for r in records if r['group'] == group]
        completed = [total(r) for r in pool if r['outcome'] == 'complete']
        spent = sum(map(total, pool))
        groups[group] = {
            'tasks': len(pool), 'completed': len(completed),
            'blocked': sum(r['outcome'] == 'blocked' for r in pool),
            'measured': sum(total(r) > 0 for r in pool),
            'human_seconds_including_unfinished': round(spent, 2),
            'machine_seconds': round(sum(r['machine_ms'] for r in pool) / 1000, 2),
            'completed_median_seconds': round(statistics.median(completed), 2) if completed else None,
            'completed_mean_seconds': round(statistics.mean(completed), 2) if completed else None,
            'spent_seconds_per_completed_including_unfinished': round(spent / len(completed), 2) if completed else None,
            'rework_seconds': round(sum(r['seconds'].get('rework', 0) for r in pool), 2),
            'blocked_reasons': [{'char': r['char'], 'reason': r['note']} for r in pool if r['outcome'] == 'blocked'],
        }
    return {'measurement_status': 'measured' if any(total(r) > 0 for r in records) else 'not_started',
            'full_dataset_estimate': None, 'groups': groups}


if __name__ == '__main__':
    # Empty records are not a zero-cost estimate.
    empty = {'pipeline_sha256': json.loads(Path(__file__).with_name('samples.json').read_text())['pipeline_sha256'],
             'records': [{'char': s['char'], 'group': s['cost_group'], 'outcome': 'pending', 'seconds': {}, 'machine_ms': 0}
                         for s in json.loads(Path(__file__).with_name('samples.json').read_text())['samples']]}
    assert summarize(empty)['groups']['missing']['completed_mean_seconds'] is None
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).with_name('records.json')
    print(json.dumps(summarize(json.loads(path.read_text(encoding='utf-8'))), ensure_ascii=False, indent=2))
