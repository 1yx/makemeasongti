#!/usr/bin/env python3
"""Drive the production pipeline headlessly: generate -> browser geometry check
-> (safe) native-cut repair, exactly mirroring app/production.js check().

Skips characters that are already accepted or already checked with the current
candidate revision, so the run is resumable. Appends one JSON line per character
to data/run-log.jsonl (git-ignored).

Usage:
  python3 scripts/production/drive.py --batch bi31
  python3 scripts/production/drive.py --chars 一二三
  python3 scripts/production/drive.py --file chars.txt
  python3 scripts/production/drive.py --gsc          # 8,105 GSC targets
  python3 scripts/production/drive.py --all          # GSC + regression chars
Options: --fresh (ignore run log + stored candidates), --limit N, --port 4405
"""
import argparse
import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright
except ModuleNotFoundError:
    # The project Python with playwright is python3.9 (Homebrew, used by the CLI).
    py39 = '/opt/homebrew/opt/python@3.9/bin/python3.9'
    if sys.executable != py39 and os.path.exists(py39):
        os.execv(py39, [py39] + sys.argv)
    raise

ROOT = Path(__file__).resolve().parents[2]
LOG = ROOT / 'data/run-log.jsonl'

CHECK_JS = """
async (chars) => {
  const {rasterize, measure} = await import('/geometry.js');
  const request = async (route, body) => {
    const r = await fetch(route, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  };
  const out = [];
  for (const char of chars) {
    const t0 = performance.now();
    let before;
    try {
      before = await (await fetch('/api/character?char=' + encodeURIComponent(char))).json();
    } catch (e) { out.push({char, error: 'load: ' + e.message}); continue; }
    if (before.accepted) { out.push({char, skipped: 'accepted'}); continue; }
    const prior = before.candidate;
    if (prior && prior.geometry && !['stale', 'failed'].includes(prior.status)) {
      out.push({char, skipped: 'already_checked', status: prior.status, reasons: prior.reasons,
        count: prior.glyph.strokes.length, expected: prior.expected_count,
        missing_px: prior.geometry.missing_px, overflow_px: prior.geometry.overflow_px}); continue;
    }
    let candidate;
    try { candidate = await request('/api/generate', {char}); }
    catch (e) { out.push({char, error: 'generate: ' + e.message}); continue; }
    if (candidate.accepted) { out.push({char, skipped: 'accepted'}); continue; }
    if (candidate.status === 'failed') { out.push({char, status: 'failed', reasons: candidate.reasons, error: candidate.error}); continue; }
    try {
      const original = rasterize([candidate.path], 1024), medians = candidate.glyph.medians.map(m => m || []);
      const metrics = measure(candidate.glyph.strokes, original, medians, 1024);
      let checked = await request('/api/check', {char, revision: candidate.revision, metrics});
      if ((metrics.missing_px > 2 || metrics.overflow_px > 2) && candidate.raw?.length === candidate.expected_count && candidate.bridges.length) {
        const restored = measure(candidate.order.map(i => candidate.raw[i]), original, medians, 1024);
        const improved = restored.missing_px <= metrics.missing_px && restored.overflow_px <= metrics.overflow_px
          && restored.missing_px + restored.overflow_px < metrics.missing_px + metrics.overflow_px;
        if (improved && restored.missing_px <= 2 && restored.overflow_px <= 2 && !restored.empty_strokes.length
            && !restored.fragmented_strokes.length && restored.strokes.every(s => !s.median_points_outside)) {
          try { checked = await request('/api/repair', {char, revision: candidate.revision, metrics: restored}); } catch (e) {}
        }
      }
      out.push({char, status: checked.status, reasons: checked.reasons, count: checked.glyph.strokes.length,
        expected: checked.expected_count, missing_px: checked.geometry.missing_px, overflow_px: checked.geometry.overflow_px,
        method: checked.method, ms: Math.round(performance.now() - t0)});
    } catch (e) { out.push({char, error: 'check: ' + e.message}); }
  }
  return out;
}
"""

LIST_JS = """
async (query) => {
  const chars = [], tiers = [];
  const fetchAll = async q => {
    for (let offset = 0; ; offset += 20) {
      const r = await fetch('/api/catalog?' + q + '&offset=' + offset);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      for (const row of data.rows) { chars.push(row.char); tiers.push(row.tier); }
      if (chars.length >= data.total) break;
    }
  };
  // 默认目录不含 tier 0 回归字；--all 需要另拉 bi31 批次
  await fetchAll(query);
  if (!query) {
    const before = chars.length;
    await fetchAll('batch=bi31');
    if (chars.length < before + 26) throw new Error('bi31 regression batch missing');
  }
  return [chars, tiers];
}
"""


def up(port: int) -> bool:
    # /api/catalog computes summaries over every stored candidate and gets slow
    # mid-run; probe a static asset instead so startup detection stays fast.
    # The unified server serves /geometry.js; it has no /production.js.
    try:
        urllib.request.urlopen(f'http://127.0.0.1:{port}/geometry.js', timeout=5)
        return True
    except Exception:
        return False


def logged_done() -> set:
    """Stats only: characters whose last log row has no error. Skips are decided
    server-side (/api/character reports stale/accepted), never from the log."""
    done = set()
    if LOG.exists():
        for line in LOG.read_text(encoding='utf-8').splitlines():
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                continue
            if row.get('error') or row.get('skipped') == 'retry':
                continue
            done.add(row['char'])
    return done


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--chars')
    source.add_argument('--file')
    source.add_argument('--batch')
    source.add_argument('--gsc', action='store_true')
    source.add_argument('--all', action='store_true')
    parser.add_argument('--fresh', action='store_true')
    parser.add_argument('--limit', type=int, default=0)
    parser.add_argument('--port', type=int, default=4410)
    args = parser.parse_args()

    server = None
    if not up(args.port):
        import os
        env = {**os.environ, 'PORT': str(args.port)}
        server = subprocess.Popen(['node', 'app/server.mjs'], cwd=ROOT,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT, env=env)
        for _ in range(120):
            if up(args.port):
                break
            time.sleep(0.5)
        else:
            server.terminate()
            raise SystemExit('production server did not start')

    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            page = browser.new_page()
            page.set_default_timeout(900_000)
            page.goto(f'http://localhost:{args.port}/')
            if args.chars:
                chars = list(args.chars)
            elif args.file:
                chars = [c for c in (ROOT / args.file).read_text(encoding='utf-8').split() if c]
            else:
                query = 'batch=' + args.batch if args.batch else ''
                chars, tiers = page.evaluate(LIST_JS, query)
                if args.gsc:
                    chars = [c for c, tier in zip(chars, tiers) if tier > 0]
            pending = list(chars)
            if args.limit:
                pending = pending[:args.limit]
            print(f'driving {len(pending)} of {len(chars)} chars (server-side skip applies)', flush=True)
            started = time.time()
            for i in range(0, len(pending), 5):
                batch = pending[i:i + 5]
                try:
                    rows = page.evaluate(CHECK_JS, batch)
                except Exception:
                    try:  # one retry per batch: browser hiccups must not kill a 3h run
                        rows = page.evaluate(CHECK_JS, batch)
                    except Exception as error:
                        rows = [{'char': c, 'error': f'batch: {error}'} for c in batch]
                for row in rows:
                    row['ts'] = time.strftime('%Y-%m-%dT%H:%M:%S')
                    LOG.parent.mkdir(parents=True, exist_ok=True)
                    with LOG.open('a', encoding='utf-8') as stream:
                        stream.write(json.dumps(row, ensure_ascii=False) + '\n')
                    if row.get('error'):
                        print('ERR ' + json.dumps(row, ensure_ascii=False), flush=True)
                    else:
                        print(f"[{i + len(batch)}/{len(pending)}] {row['char']} {row.get('status', row.get('skipped'))}"
                              f" {row.get('count', '?')}/{row.get('expected', '?')} "
                              f"{row.get('missing_px', '-')}/{row.get('overflow_px', '-')}"
                              f" {row.get('method', '')} {row.get('ms', 0)}ms", flush=True)
            print(f'done in {time.time() - started:.0f}s', flush=True)
            browser.close()
    finally:
        if server:
            server.terminate()
            server.wait(timeout=10)


if __name__ == '__main__':
    main()
