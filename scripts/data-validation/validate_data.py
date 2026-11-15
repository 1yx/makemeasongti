#!/usr/bin/env python3
"""Check local input structure; print JSON. Exit 1 for invalid input, not known review items."""
import csv
import hashlib
import json
import math
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
VENDOR = ROOT / 'vendor'
EXPECTED_TSV_SHA = '7b63722ad80808a83a0b78ae8514c0913ebd79a726dc5b1835ca5414daa6e575'


def valid_medians(value):
    return (isinstance(value, list) and bool(value) and all(
        isinstance(stroke, list) and len(stroke) >= 2 and all(
            isinstance(point, list) and len(point) == 2 and all(
                type(n) in (int, float) and math.isfinite(n) for n in point)
            for point in stroke) for stroke in value))


def audit():
    errors, chars, tier_counts = [], [], {}
    for tier, expected in ((1, 3500), (2, 3000), (3, 1605)):
        lines = (VENDOR / f'gsc/gsc_tier_{tier}.txt').read_text().splitlines()
        tier_counts[str(tier)] = len(lines)
        if len(lines) != expected:
            errors.append(f'tier {tier}: expected {expected} rows')
        for line in lines:
            cols = line.split()
            if len(cols) != 2 or len(cols[1]) != 1 or cols[0] != f'{len(chars) + 1:04d}':
                errors.append(f'invalid GSC row: {line}')
            if len(cols) == 2:
                chars.append(cols[1])
    gsc = set(chars)
    if len(gsc) != 8105 or len(chars) != 8105:
        errors.append('GSC must contain exactly 8105 unique characters')
    tsv = VENDOR / 'tsv/汉字笔顺表_通用规范汉字8105.tsv'
    sha = hashlib.sha256(tsv.read_bytes()).hexdigest()
    if sha != EXPECTED_TSV_SHA:
        errors.append('TSV hash differs from provenance')
    with tsv.open(encoding='utf-8-sig') as stream:
        rows = list(csv.DictReader(stream, delimiter='\t'))
    if len(rows) != 8105 or len({r['汉字'] for r in rows}) != 8105 or {r['汉字'] for r in rows} != gsc:
        errors.append('TSV must contain exactly the GSC character set without duplicates')
    medians = {}
    for f in sorted((VENDOR / 'makemeahanzi-medians').glob('*.json')):
        try:
            value = json.loads(f.read_text())['medians']
            if len(f.stem) != 1 or not valid_medians(value):
                errors.append(f'invalid medians: {f.name}')
            else:
                medians[f.stem] = value
        except (ValueError, KeyError, TypeError) as exc:
            errors.append(f'{f.name}: {exc}')
    if set(medians) - gsc:
        errors.append('medians contain non-GSC characters')
    mismatches = []
    type_names = {'1': '横', '2': '竖', '3': '撇', '4': '点/捺', '5': '折'}
    for index, row in enumerate(rows):
        ch, code = row['汉字'], row['笔顺码（1横2竖3撇4点/捺5折）']
        count = int(row['笔画数'])
        if len(ch) != 1 or row['Unicode'] != f'U+{ord(ch):04X}' or count != len(code) or set(code) - set('12345'):
            errors.append(f'TSV code/count/Unicode invalid: {ch}')
        elif row['笔顺（五类笔形）'] != '-'.join(type_names[x] for x in code):
            errors.append(f'TSV code/type labels differ: {ch}')
        if index >= len(chars) or ch != chars[index] or row['总表序号'] != str(index + 1):
            errors.append(f'TSV order differs from GSC: {ch}')
        if ch in medians and len(medians[ch]) != count:
            mismatches.append({'char': ch, 'median_count': len(medians[ch]), 'tsv_count': count})
    inventory = []
    for f in sorted(VENDOR.rglob('*')):
        if f.is_file() and f.name != 'README.md' and f.parent.name != 'makemeahanzi-medians':
            inventory.append({'path': str(f.relative_to(ROOT)), 'sha256': hashlib.sha256(f.read_bytes()).hexdigest()})
    median_digest = hashlib.sha256()
    for f in sorted((VENDOR / 'makemeahanzi-medians').glob('*.json')):
        median_digest.update(f.name.encode() + b'\0' + f.read_bytes() + b'\0')
    inventory.append({'path': 'vendor/makemeahanzi-medians/', 'sha256_sorted_names_and_contents': median_digest.hexdigest()})
    licenses = {folder.name: [str(f.relative_to(ROOT)) for f in folder.rglob('*')
                if f.is_file() and any(x in f.name.lower() for x in ('license', 'copying', 'notice', 'arphicpl', 'ofl'))]
                for folder in sorted(VENDOR.iterdir()) if folder.is_dir()}
    return {'gsc_count': len(chars), 'tier_counts': tier_counts,
            'non_bmp_count': sum(ord(c) > 0xffff for c in gsc),
            'median_count': len(medians), 'missing_count': len(gsc - medians.keys()),
            'missing_by_tier': dict(Counter(r['级别'] for r in rows if r['汉字'] not in medians)),
            'tsv_count': len(rows), 'tsv_sha256': sha,
            'count_mismatches': mismatches, 'license_files': licenses,
            'errors': errors, 'inventory': inventory}


if __name__ == '__main__':
    assert valid_medians([[[0, 1], [2, 3]]])
    assert not valid_medians([[[0, float('nan')], [2, 3]]])
    assert not valid_medians([[[0, 1]]])
    result = audit()
    print(json.dumps(result, ensure_ascii=False, indent=2))
    raise SystemExit(bool(result['errors']))
