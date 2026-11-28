// 审图页拼页：同一张候选 SVG 的多视图网格经 Playwright 出一张 PNG；尺寸固定、每窗标题带笔号与接点坐标。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {chromium} from 'playwright';
import {junctionWindows, reviewPageHtml, reviewPagePng} from '../../scripts/candidate-inspection/review-page.mjs';
import {read, autoFile, fontFile} from '../../scripts/candidate-inspection/lib.mjs';

const pngSize = file => {
  const b = fs.readFileSync(file);
  assert.equal(b.toString('latin1', 1, 4), 'PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

test('那：审图页 1808x1100，HTML 含各窗标题，窗数 1..6', async () => {
  const candidate = read(autoFile('那')), input = read(fontFile('那'));
  const windows = junctionWindows(candidate, input);
  assert.ok(windows.length >= 1 && windows.length <= 6);
  const html = reviewPageHtml(candidate, input, windows);
  for (const [k, w] of windows.entries()) assert.ok(html.includes(`${k + 1}. ${w.title}`), '缺标题 ' + w.title);
  assert.ok((html.match(/<svg /g) || []).length === windows.length + 1, '全字一张 + 每窗一张 SVG');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-page-'));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const file = path.join(dir, '90a3.png');
    await reviewPagePng(page, html, file);
    assert.deepEqual(pngSize(file), [1808, 1100]);
  } finally { await browser.close(); fs.rmSync(dir, {recursive: true, force: true}); }
});
