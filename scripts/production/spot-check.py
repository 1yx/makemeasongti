#!/usr/bin/env python3
"""3.3 spot-check: independently re-verify a stratified sample of ACCEPTED glyphs.

For each sampled char: confirm data/reviewed/{char}.json has exactly three
fields, stroke/median counts match the TSV baseline, and the browser-remeasured
geometry (shared geometry.js, fresh rasterization) meets the acceptance
thresholds. Manual playback review remains human work; this is the machine
side of the sampling rule.

Usage: python3 scripts/production/spot-check.py [--rate 0.02] [--min 20] [--seed 20261116]
Prints and writes scripts/production/spot-check-report.json.
"""
import argparse
import csv
import json
import random
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright
except ModuleNotFoundError:
    py39 = '/opt/homebrew/opt/python@3.9/bin/python3.9'
    if sys.executable != py39 and Path(py39).exists():
        import os
        os.execv(py39, [py39] + sys.argv)
    raise

ROOT = Path(__file__).resolve().parents[2]

CHECK_JS = """
async (entries) => {
  const {measure, rasterize} = await import('/geometry.js');
  const out = [];
  for (const e of entries) {
    const data = await (await fetch('/api/character?char=' + encodeURIComponent(e.char))).json();
    const path = data.candidate?.path;
    if (!path) { out.push({char: e.char, missing_px: -1, overflow_px: -1, empty: -1, fragmented: -1, outside: -1, no_outline: true}); continue; }
    const m = measure(e.glyph.strokes, rasterize([path], 1024), e.glyph.medians, 1024);
    out.push({char: e.char, missing_px: m.missing_px, overflow_px: m.overflow_px,
      empty: m.empty_strokes.length, fragmented: m.fragmented_strokes.length,
      outside: m.strokes.filter(s => s.median_points_outside).length});
  }
  return out;
}
"""


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--rate', type=float, default=0.02)
    parser.add_argument('--min', dest='minimum', type=int, default=20)
    parser.add_argument('--seed', type=int, default=20261116)
    parser.add_argument('--port', type=int, default=4410)
    args = parser.parse_args()

    tsv = {}
    text = (ROOT / 'vendor/tsv/汉字笔顺表_通用规范汉字8105.tsv').read_text(encoding='utf-8-sig')
    lines = text.splitlines()
    head = lines[0].split('\t')
    key = next(i for i, h in enumerate(head) if h.startswith('笔顺码'))
    for line in lines[1:]:
        cells = line.split('\t')
        if cells and cells[0]:
            tsv[cells[0]] = cells[key]

    reviewed_dir = ROOT / 'data/reviewed'
    tier_sets = {t: {l.strip().split()[-1] for l in (ROOT / f'vendor/gsc/gsc_tier_{t}.txt').read_text().splitlines() if l.strip()} for t in (1, 2, 3)}
    by_tier = {1: [], 2: [], 3: [], 0: []}
    for f in reviewed_dir.glob('*.json'):
        g = json.loads(f.read_text())
        entry_tier = next((t for t in (1, 2, 3) if g['char'] in tier_sets[t]), 0)
        by_tier[entry_tier].append(g)

    rng = random.Random(args.seed)
    sample = []
    for tier, glyphs in by_tier.items():
        if not glyphs:
            continue
        take = max(args.minimum if tier else 0, round(len(glyphs) * args.rate))
        sample.extend(rng.sample(glyphs, min(take, len(glyphs))))

    rows, problems = [], []
    for g in sample:
        char = g['char']
        if sorted(g.keys()) != ['char', 'medians', 'strokes']:
            problems.append({'char': char, 'issue': 'fields'})
            continue
        base = tsv.get(char)
        n = len(g['strokes'])
        if len(g['medians']) != n:
            problems.append({'char': char, 'issue': f'medians {len(g["medians"])} != strokes {n}'})
        if base and len(base) != n:
            problems.append({'char': char, 'issue': f'{n} strokes vs TSV {len(base)}'})

    server = None
    if not up(args.port):
        server = subprocess.Popen(['node', 'app/production-server.mjs'], cwd=ROOT,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
        for _ in range(120):
            if up(args.port):
                break
            time.sleep(0.5)
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            page = browser.new_page()
            page.set_default_timeout(300_000)
            page.goto(f'http://localhost:{args.port}/')
            checked = []
            for i in range(0, len(sample), 8):
                batch = sample[i:i + 8]
                checked.extend(page.evaluate(CHECK_JS, [{'char': g['char'], 'glyph': {'strokes': g['strokes'], 'medians': g['medians']}} for g in batch]))
            browser.close()
    finally:
        if server:
            server.terminate()
            server.wait(timeout=10)

    for m in checked:
        if m.get('no_outline'):
            problems.append({'char': m['char'], 'issue': 'no stored outline (candidate missing)'})
        elif m['missing_px'] > 2 or m['overflow_px'] > 2 or m['empty'] or m['fragmented'] or m['outside']:
            problems.append({'char': m['char'], 'issue': f"geometry {m['missing_px']}/{m['overflow_px']} empty={m['empty']} frag={m['fragmented']} outside={m['outside']}"})
        rows.append(m)

    report = {'generated_at': time.strftime('%Y-%m-%dT%H:%M:%S'), 'seed': args.seed, 'rate': args.rate,
              'sampled': len(sample), 'geometry_remeasured': len(rows),
              'accepted_by_tier': {str(t): len(v) for t, v in by_tier.items()},
              'problems': problems,
              'verdict': 'PASS' if not problems else f'FAIL ({len(problems)} problems)'}
    out = ROOT / 'scripts/production/spot-check-report.json'
    out.write_text(json.dumps(report, ensure_ascii=False, indent=1))
    print(json.dumps(report, ensure_ascii=False, indent=1))
    if problems:
        raise SystemExit(1)


def up(port: int) -> bool:
    try:
        urllib.request.urlopen(f'http://127.0.0.1:{port}/api/catalog', timeout=1)
        return True
    except Exception:
        return False


if __name__ == '__main__':
    main()
