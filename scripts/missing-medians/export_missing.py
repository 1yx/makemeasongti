#!/usr/bin/env python3
"""Run with python3 scripts/missing-medians/export_missing.py; writes missing.txt."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def main():
    chars = [line.split()[1] for tier in (1, 2, 3)
             for line in (ROOT / f'vendor/gsc/gsc_tier_{tier}.txt').read_text(encoding='utf-8').splitlines()]
    existing = {f.stem for f in (ROOT / 'vendor/makemeahanzi-medians').glob('*.json')}
    assert len(chars) == len(set(chars)) == 8105, 'Expected 8105 unique GSC characters'
    assert existing <= set(chars), 'Unexpected non-GSC medians'
    missing = ''.join(ch for ch in chars if ch not in existing)
    assert len(missing) == len(set(missing)) == 1271, 'Missing character baseline changed; review before exporting'
    output = Path(__file__).with_name('missing.txt')
    output.write_text(missing, encoding='utf-8')
    assert output.read_text(encoding='utf-8') == missing
    print(f'Exported {len(missing)} characters to {output}')


if __name__ == '__main__':
    main()
