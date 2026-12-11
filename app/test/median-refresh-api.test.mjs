// 审查页加载时按需刷新中线（OpenSpec recompute-medians-from-outline D21）：/api/character?char=X 对还没刷新过的已验收字，
// 返回的候选里就是按轮廓量算出的中线，并且产物、验收记录、候选已落盘；再请求一次不重算（候选带规则指纹）。
// 用仓库里第一个「人工确认过、有存档候选」的字（人工确认过的刷新不看重判结果，只有门禁能拦），把三份记录拷到隔离的 DATA_DIR，
// 在副本里抹掉刷新记录（候选与验收记录的 median_refresh）当作「没刷新过」，再起服务端；仓库数据不动——全量刷新之后仓库里已经没有没刷新过的已验收字。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {test} from 'node:test';

const root = new URL('../../', import.meta.url).pathname;
const dataDir = path.join(root, 'data');
const hex = char => char.codePointAt(0).toString(16);
async function freePort() { const probe = net.createServer(); await new Promise((r, j) => { probe.once('error', j); probe.listen(0, '127.0.0.1', r); }); const port = probe.address().port; await new Promise(r => probe.close(r)); return port; }

function confirmedAccepted() {
  const reviews = path.join(dataDir, 'reviews');
  for (const f of fs.readdirSync(reviews).sort()) {
    if (!f.endsWith('.json')) continue;
    const text = fs.readFileSync(path.join(reviews, f), 'utf8');
    let review; try { review = JSON.parse(text); } catch { continue; }
    if (!['reviewed_pass', 'automatic_pass'].includes(review.decision) || !review.confirmed) continue;
    const char = String.fromCodePoint(parseInt(f, 16));
    if (char === '珌' || !fs.existsSync(path.join(dataDir, 'auto', f)) || !fs.existsSync(path.join(dataDir, 'reviewed', char + '.json'))) continue;
    // 判为保留的字（候选的刷新记录带 kept）在副本里也抹掉记录，刷新会重新算；门禁不过会再次保留，那就换下一个
    try { if (JSON.parse(fs.readFileSync(path.join(dataDir, 'auto', f), 'utf8')).median_refresh?.kept) continue; } catch {}
    return char;
  }
  return null;
}

test('审查页加载时按需刷新：/api/character 对没刷新过的已验收字返回新中线并落盘，再请求不重算', async t => {
  const char = confirmedAccepted();
  if (!char) { t.diagnostic('仓库里没有带存档候选的已验收字，跳过'); return; }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'songti-mr-api-'));
  for (const d of ['reviews', 'reviewed', 'auto', 'bridges']) fs.mkdirSync(path.join(dir, d), {recursive: true});
  for (const [from, to] of [[`auto/${hex(char)}.json`, `auto/${hex(char)}.json`], [`reviewed/${char}.json`, `reviewed/${char}.json`], [`reviews/${hex(char)}.json`, `reviews/${hex(char)}.json`]]) fs.copyFileSync(path.join(dataDir, from), path.join(dir, to));
  // 副本里抹掉刷新记录：候选的 median_refresh 与验收记录的 median_refresh，当作没刷新过
  for (const rel of [`auto/${hex(char)}.json`, `reviews/${hex(char)}.json`]) { const p = path.join(dir, rel), j = JSON.parse(fs.readFileSync(p, 'utf8')); delete j.median_refresh; fs.writeFileSync(p, JSON.stringify(j)); }
  const before = JSON.parse(fs.readFileSync(path.join(dir, 'reviewed', char + '.json'), 'utf8'));
  const port = await freePort(), base = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['app/server/index.mjs'], {cwd: root, env: {...process.env, PORT: String(port), DATA_DIR: dir, OUTLINE_MEDIANS: 'on'}, stdio: ['ignore', 'pipe', 'pipe']});
  let err = ''; child.stderr.on('data', d => { err += d; });
  try {
    await new Promise((res, rej) => { child.once('error', rej); child.stdout.once('data', res); });
    const first = await (await fetch(`${base}/api/character?char=${encodeURIComponent(char)}`)).json();
    assert.ok(first.candidate?.glyph?.medians?.length, JSON.stringify(first).slice(0, 200));
    assert.equal(first.candidate.accepted ?? first.accepted, true, '刷新后仍是已验收');
    assert.equal(first.candidate.median_source, 'outline-legs-v1');
    assert.match(first.candidate.median_refresh.rules, /^[0-9a-f]{12}$/);
    const product = JSON.parse(fs.readFileSync(path.join(dir, 'reviewed', char + '.json'), 'utf8'));
    const review = JSON.parse(fs.readFileSync(path.join(dir, 'reviews', hex(char) + '.json'), 'utf8'));
    assert.deepEqual(product.medians, first.candidate.glyph.medians, '产物里的中线就是返回的中线');
    assert.deepEqual(product.strokes, before.strokes, '轮廓不动');
    assert.equal(review.median_refresh.rules, first.candidate.median_refresh.rules, '验收记录同步');
    assert.ok(fs.readdirSync(path.join(dir, 'tmp')).some(d => d.startsWith('refresh-medians-onload-')), '写回前备份到 DATA_DIR/tmp/refresh-medians-onload-<日期>/');
    const second = await (await fetch(`${base}/api/character?char=${encodeURIComponent(char)}`)).json();
    assert.deepEqual(second.candidate.glyph.medians, product.medians);
    assert.equal(second.candidate.median_refresh.at, first.candidate.median_refresh.at, '第二次没有重算（时间戳不变）');
    t.diagnostic(`${char}：换 ${first.candidate.median_refresh.strokes.length} 笔`);
  } finally { child.kill(); fs.rmSync(dir, {recursive: true, force: true}); }
  assert.ok(!/median-refresh/.test(err), `服务端报错：${err.slice(0, 300)}`);
});
