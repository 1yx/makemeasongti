#!/usr/bin/env python3
"""Run a browser check payload (geometry.check.js style) headlessly.

The payload files are written for Playwright browser_run_code_unsafe:
`async (page) => { const tab = await page.context().newPage(); ... return await tab.evaluate(<browser JS>); }`.
This runner extracts the inner browser JS, evaluates it on a page of the same
origin, and prints the JSON result. Equivalent regression, no MCP session needed.

Usage: python3 scripts/browser-check.py <payload.js> [port]   (default 4401)
"""
import json
import os
import re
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

ROOT = Path(__file__).resolve().parents[1]


def browser_js(payload_path: str) -> str:
    text = (ROOT / payload_path).read_text(encoding='utf-8')
    match = re.search(r'tab\.evaluate\((.*)\);[^}]*\}\s*finally', text, re.S)
    if not match:
        raise ValueError('Payload does not match the expected tab.evaluate shape: ' + payload_path)
    return '(' + match.group(1).strip() + ')()'


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit('usage: browser-check.py <payload.js> [port]')
    payload_path, port = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 4401
    origin = f'http://localhost:{port}'

    static = subprocess.Popen(
        [sys.executable, '-m', 'http.server', str(port), '--bind', '127.0.0.1'],
        cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(50):
            try:
                urllib.request.urlopen(f'http://127.0.0.1:{port}/', timeout=0.5)
                break
            except Exception:
                time.sleep(0.2)
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            page = browser.new_page()
            page.goto(origin + '/app/lib/production-core.mjs')
            result = page.evaluate(browser_js(payload_path))
            browser.close()
    finally:
        static.terminate()
        static.wait(timeout=10)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == '__main__':
    main()
