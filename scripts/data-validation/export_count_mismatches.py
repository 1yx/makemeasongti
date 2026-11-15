#!/usr/bin/env python3
"""Run with python3 scripts/data-validation/export_count_mismatches.py; writes count-mismatches.txt."""
from pathlib import Path
from validate_data import audit


def main():
    report = audit()
    assert not report['errors'], report['errors']
    chars = ''.join(item['char'] for item in report['count_mismatches'])
    assert len(chars) == len(set(chars)) == 18, 'Count mismatch baseline changed'
    output = Path(__file__).with_name('count-mismatches.txt')
    output.write_text(chars, encoding='utf-8')
    assert output.read_text(encoding='utf-8') == chars
    print(f'Exported {len(chars)} characters to {output}')


if __name__ == '__main__':
    main()
