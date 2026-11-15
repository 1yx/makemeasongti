#!/usr/bin/env python3
"""Audit a downloaded hanzi-chai repertoire; expand stroke order, not font geometry."""
import argparse
import collections
import csv
import hashlib
import json
import re
import subprocess
import zlib
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DEFAULT = ROOT / 'vendor/hanzi-chai-repertoire/repertoire.json.deflate'
sys.path.insert(0, str(ROOT / 'app'))
from repertoire import Repertoire


def audit(path):
    packed = path.read_bytes()
    rows = json.loads(zlib.decompress(packed))
    db = {chr(r['unicode']): r for r in rows}
    assert len(rows) == len(db), 'Duplicate codepoints'
    tiers = {n: [line.split()[-1] for line in (ROOT / f'vendor/gsc/gsc_tier_{n}.txt').read_text().splitlines() if line.strip()] for n in (1, 2, 3)}
    gsc = [ch for chars in tiers.values() for ch in chars]
    assert len(gsc) == len(set(gsc)) == 8105
    classifier_path = ROOT / 'vendor/hanzi-chai/packages/hanzi-chai/src/classifier.ts'
    classifier_text = classifier_path.read_text()
    block = re.search(r'const 默认分类器 = \{(.*?)\n\};', classifier_text, re.S).group(1)
    classifier = {name: code for name, code in re.findall(r'^\s*(\S+):\s*([1-5]),', block, re.M)}
    assert len(classifier) == 41
    with (ROOT / 'vendor/tsv/汉字笔顺表_通用规范汉字8105.tsv').open(encoding='utf-8-sig') as f:
        tsv = {r['汉字']: r for r in csv.DictReader(f, delimiter='\t')}
    code_key = next(k for k in next(iter(tsv.values())) if k.startswith('笔顺码'))

    repertoire = Repertoire(packed)
    selected, expand, closure = repertoire.selected, repertoire.expand, repertoire.closure
    fallback_tags, skipped_references = repertoire.fallback_tags, repertoire.skipped_references

    mismatches, failures, sequence_matches, count_matches = [], [], [], []
    for ch in gsc:
        try:
            strokes = expand(ch)
            seq = ''.join(classifier[s[0]] for s in strokes)
            expected = tsv[ch]
            if len(strokes) == int(expected['笔画数']):
                count_matches.append(ch)
            if seq == expected[code_key]:
                sequence_matches.append(ch)
            else:
                mismatches.append({'char': ch, 'chai_count': len(strokes), 'tsv_count': int(expected['笔画数']),
                                   'chai_code': seq, 'tsv_code': expected[code_key],
                                   'features': [s[0] for s in strokes], 'glyph': selected(ch)[1]})
        except (ValueError, KeyError, IndexError) as e:
            failures.append({'char': ch, 'error': str(e)})
    used = set()
    for ch in gsc:
        try:
            closure(ch, used)
        except ValueError:
            pass
    valid_used = []
    for ch in used:
        try:
            selected(ch)
            valid_used.append(ch)
        except ValueError:
            pass
    targets = [t['char'] for t in json.loads((HERE.parent / 'radical-transfer-validation/inputs.json').read_text())['targets']]
    samples = {}
    for ch in dict.fromkeys(['珌', '必', '心', '王', '国', '建', *targets]):
        try:
            strokes = expand(ch)
            samples[ch] = {'glyph': selected(ch)[1], 'features': [s[0] for s in strokes],
                           'code': ''.join(classifier[s[0]] for s in strokes),
                           'origins': [{'char': s[1], 'stroke_index': s[2]} for s in strokes],
                           'depends_on_bi': '必' in closure(ch)}
        except (ValueError, KeyError, IndexError) as e:
            samples[ch] = {'error': str(e)}
    assert samples['珌']['code'] == '112145434'
    assert samples['国']['code'] == '25112141', 'Enclosure must finish after its inner component'
    assert samples['建']['code'] == '51111254', 'Written component order differs from geometric operand order'
    assert samples['必']['origins'] == [{'char': '心', 'stroke_index': i} for i in (0, 1, 2)] + [{'char': '必', 'stroke_index': 3}, {'char': '心', 'stroke_index': 3}]
    missing_medians = [ch for ch in gsc if not (ROOT / f'vendor/makemeahanzi-medians/{ch}.json').exists()]
    source = {'url': 'https://chaifen.app/data/0.4.0/repertoire.json.deflate', 'file': str(path.relative_to(ROOT)) if path.is_relative_to(ROOT) else str(path),
              'sha256': hashlib.sha256(packed).hexdigest(), 'bytes': len(packed),
              'code_commit': subprocess.check_output(['git', '-C', str(ROOT / 'vendor/hanzi-chai'), 'rev-parse', 'HEAD'], text=True).strip(),
              'classifier_sha256': hashlib.sha256(classifier_path.read_bytes()).hexdigest()}
    report = {'source': source, 'selection': 'First G-compatible glyph; upstream tag-priority fallback for dependencies; upstream skips out-of-range stroke references, recorded below; strict order consumption checks; no geometric transformations.',
              'records': len(rows), 'glyph_types': dict(collections.Counter(g['type'] for r in rows for g in r['glyphs'])),
              'gsc': {'total': len(gsc), 'present': sum(ch in db for ch in gsc),
                      'tiers': {n: {'total': len(chars), 'present': sum(ch in db for ch in chars), 'count_matches': sum(ch in count_matches for ch in chars), 'sequence_matches': sum(ch in sequence_matches for ch in chars)} for n, chars in tiers.items()},
                      'expanded': len(gsc) - len(failures), 'count_matches': len(count_matches), 'sequence_matches': len(sequence_matches),
                      'missing_upstream_medians': len(missing_medians), 'missing_medians_expandable': sum(ch in sequence_matches for ch in missing_medians),
                      'non_bmp': sum(ord(ch) > 0xffff for ch in gsc), 'failures': failures, 'mismatches': mismatches},
              'used_records': len(valid_used), 'used_types': dict(collections.Counter(selected(ch)[1]['type'] for ch in valid_used)),
              'dependency_tag_fallbacks': fallback_tags, 'skipped_references': skipped_references,
              'bi_targets': {'total': len(targets), 'expanded': sum('error' not in samples[ch] for ch in targets), 'depends_on_bi': sum(samples[ch].get('depends_on_bi', False) for ch in targets),
                             'direct_right_bi': sum(samples[ch].get('glyph', {}).get('operator') == '⿰' and samples[ch]['glyph'].get('operandList', [])[-1:] == ['必'] for ch in targets)},
              'samples': samples}
    (HERE / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + '\n')
    (HERE / 'mismatches.txt').write_text(''.join(r['char'] for r in mismatches) + '\n')
    print(json.dumps({k: report[k] for k in ['records', 'glyph_types', 'used_records', 'used_types', 'bi_targets']}, ensure_ascii=False))
    print(json.dumps({k: v for k, v in report['gsc'].items() if k not in ('mismatches', 'failures')}, ensure_ascii=False))
    print('Failures:', failures)
    print('Mismatches:', ''.join(r['char'] for r in mismatches))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, default=DEFAULT)
    audit(parser.parse_args().input.resolve())
