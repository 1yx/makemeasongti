#!/usr/bin/env python3
"""Run with python3 scripts/font-validation/export_non_bmp.py; writes non-bmp.txt."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def main():
    chars = [line.split()[1] for tier in (1, 2, 3)
             for line in (ROOT / f'vendor/gsc/gsc_tier_{tier}.txt').read_text(encoding='utf-8').splitlines()]
    assert len(chars) == len(set(chars)) == 8105, 'Expected 8105 unique GSC characters'
    non_bmp = ''.join(ch for ch in chars if ord(ch) > 0xFFFF)
    assert len(non_bmp) == len(set(non_bmp)) == 196, 'Non-BMP character baseline changed'
    output = Path(__file__).with_name('non-bmp.txt')
    output.write_text(non_bmp, encoding='utf-8')
    assert output.read_text(encoding='utf-8') == non_bmp
    print(f'Exported {len(non_bmp)} characters to {output}')


if __name__ == '__main__':
    main()
