#!/usr/bin/env python3
"""Audit local WenJin cmap coverage; optionally render comparison (not a visual verdict).

Run: uv run --with fonttools python3 scripts/font-validation/validate_wenjin.py
Use --render with pillow plus UKai/HanaMin reference files; visual review remains manual.
"""

import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
WENJIN = pathlib.Path(__file__).resolve().parents[2] / 'vendor/wenjin/ttf'
UKAI = pathlib.Path('/tmp/ukai/usr/share/fonts/truetype/arphic/ukai.ttc')
FACES = ['WenJinMinchoP0-Regular.ttf', 'WenJinMinchoP2-Regular.ttf', 'WenJinMinchoP3-Regular.ttf']

# J/G 敏感字：直骨令者真具温黑写角着边红（部件级 + 独立字级差异代表）
SENSITIVE = '直骨令者真具温黑写角着边红'


def load_cmaps():
    from fontTools.ttLib import TTFont
    cmaps, metadata = {}, {}
    for face in FACES:
        f = TTFont(WENJIN / face)
        cmaps[face] = f.getBestCmap()
        metadata[face] = {'units_per_em': f['head'].unitsPerEm,
                          'version': sorted({n.toUnicode() for n in f['name'].names if n.nameID == 5}),
                          'license_url': sorted({n.toUnicode() for n in f['name'].names if n.nameID == 14})}
        f.close()
    return cmaps, metadata


def gsc_chars():
    return [line.split()[1] for tier in (1, 2, 3)
            for line in (ROOT / f'vendor/gsc/gsc_tier_{tier}.txt').read_text().splitlines()]


def existing_glyphs():
    return {f.stem for f in (ROOT / 'vendor/makemeahanzi-medians').glob('*.json')}


def audit_coverage(cmaps, metadata):
    gsc = gsc_chars()
    if len(gsc) != 8105 or len(set(gsc)) != 8105:
        raise ValueError('Expected 8105 unique GSC characters')
    missing = set(gsc) - existing_glyphs()
    covered = {c for c in gsc if any(ord(c) in cm for cm in cmaps.values())}
    report = {
        'faces': {face: {**metadata[face], 'cmap_count': len(cm),
                          'gsc_coverage': sum(ord(c) in cm for c in gsc)}
                  for face, cm in cmaps.items()},
        'gsc_count': len(gsc), 'covered_count': len(covered),
        'missing_medians_count': len(missing),
        'missing_medians_covered': len(missing & covered),
        'non_bmp_count': sum(ord(c) > 0xffff for c in gsc),
        'uncovered': sorted(set(gsc) - covered, key=ord),
        'visual_review': 'not_performed', 'license_scope': 'not_determined',
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return len(covered) == len(gsc)


def render_comparison():
    """验证②：三行渲染 J/G 敏感字对比图。"""
    from PIL import Image, ImageDraw, ImageFont
    hanamin = pathlib.Path('/tmp/hanamin/HanaMinA.ttf')
    if not hanamin.exists():
        print('缺少 /tmp/hanamin/HanaMinA.ttf；跳过渲染，未进行字形审查', file=sys.stderr)
        return

    if not UKAI.exists():
        print('缺少 UKai；跳过渲染，未进行字形审查', file=sys.stderr)
        return

    cols = [
        ('文津', WENJIN / FACES[0], 0),
        ('UKai-G', UKAI, 0),
        ('Hana-J', hanamin, 0),
    ]
    S = 150
    img = Image.new('RGB', (90 + S * len(SENSITIVE), S * 3 + 40), 'white')
    d = ImageDraw.Draw(img)
    for ci, ch in enumerate(SENSITIVE):
        for ri, (label, path, idx) in enumerate(cols):
            if not path.exists():
                continue
            font = ImageFont.truetype(str(path), 110, index=idx)
            y = 30 + ri * S
            if ci == 0:
                d.text((6, y + S // 2 - 10), label, fill='blue')
            d.text((90 + ci * S + S // 2, y + S // 2), ch, fill='black', font=font, anchor='mm')
    out = pathlib.Path(__file__).parent / 'jg-compare.png'
    img.save(out)
    print(f'=== 验证② J/G 敏感字渲染 ===')
    print(f'  ✓ {out}（行=文津/UKai-G/Hana-J，列={SENSITIVE}）')
    print('图片仅供人工审阅；脚本不判定 G/J 字形。')


def main():
    cmaps, metadata = load_cmaps()
    ok = audit_coverage(cmaps, metadata)
    if '--render' in sys.argv:
        render_comparison()
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
