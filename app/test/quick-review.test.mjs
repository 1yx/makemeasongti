// 快速审查（/quick-review）：审图页清单按字表顺序、只认 <码点>.png；y／n 判定立即写入 data/ai-screen/human-review.json，
// 记录带 image_sha256，改判保留 history；审图页走 ETag 协商；无 Origin 的 POST 与无效请求被拒。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createQuickReview} from '../server/quick-review.mjs';
import {selectQueue, startIndex, PAGE} from '../../app/web/src/quick-review/queue.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const codeOf = char => char.codePointAt(0).toString(16);
const catalog = {characters: JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json'), 'utf8')).characters};

// 临时数据目录里放三张假审图页：写入顺序故意与字表顺序不同，另有一张不该被计入的 <码点>-full.png。
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quick-review-')), imageDir = path.join(dir, 'ai-screen');
  fs.mkdirSync(imageDir);
  const bytes = {世: 'png-世', 卡: 'png-卡', 一: 'png-一'};
  for (const [char, content] of Object.entries(bytes)) fs.writeFileSync(path.join(imageDir, codeOf(char) + '.png'), content);
  fs.writeFileSync(path.join(imageDir, codeOf('世') + '-full.png'), 'ignored');
  fs.writeFileSync(path.join(imageDir, 'notes.txt'), 'ignored');
  const read = file => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  const write = (file, value) => {const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(value, null, 2)); fs.renameSync(tmp, file);};
  const store = createQuickReview({dir, catalog, read, write, hash: sha256});
  return {dir, imageDir, bytes, store, file: path.join(imageDir, 'human-review.json'), cleanup: () => fs.rmSync(dir, {recursive: true, force: true})};
}

test('清单：只认 <码点>.png，按字表顺序，-full 与说明文件不计入', () => {
  const f = fixture();
  try {
    const list = f.store.list();
    assert.deepEqual(list.images.map(image => image.char), ['一', '世', '卡']);
    assert.deepEqual(list.counts, {total: 3, judged: 0, pass: 0, fail: 0});
    assert.equal(list.file, 'human-review.json');
    assert.ok(list.images.every(image => image.tier === 1 && image.file === image.code + '.png' && Number.isInteger(image.mtime) && image.size > 0));
  } finally {f.cleanup();}
});

test('判定：立即落盘、带 image_sha256；改判保留 history；同判只更新时间', () => {
  const f = fixture();
  try {
    const first = f.store.record({char: '卡', decision: 'pass'});
    assert.equal(first.decision, 'pass');
    assert.equal(first.image, codeOf('卡') + '.png');
    assert.equal(first.image_sha256, sha256(f.bytes['卡']));
    assert.deepEqual(first.counts, {total: 3, judged: 1, pass: 1, fail: 0});
    const saved = JSON.parse(fs.readFileSync(f.file, 'utf8'));
    assert.equal(saved.schema, 1);
    assert.equal(saved.updated_at, first.at);
    assert.deepEqual(Object.keys(saved.reviews), ['卡']);
    assert.equal(saved.reviews['卡'].decision, 'pass');

    const second = f.store.record({char: '卡', decision: 'fail'});
    assert.equal(second.decision, 'fail');
    assert.deepEqual(second.history, [{decision: 'pass', at: first.at}]);
    const third = f.store.record({char: '卡', decision: 'fail'});
    assert.equal(third.decision, 'fail');
    assert.deepEqual(third.history, [{decision: 'pass', at: first.at}]);
    assert.notEqual(third.at, first.at);
    assert.equal(f.store.list().reviews['卡'].decision, 'fail');
    assert.deepEqual(f.store.list().counts, {total: 3, judged: 1, pass: 0, fail: 1});
  } finally {f.cleanup();}
});

test('判定：无效决定、多字、没有审图页的字一律拒绝且不写文件', () => {
  const f = fixture();
  try {
    assert.throws(() => f.store.record({char: '卡', decision: 'y'}), /判定无效/);
    assert.throws(() => f.store.record({char: '卡片', decision: 'pass'}), /未知字符/);
    assert.throws(() => f.store.record({char: '木', decision: 'pass'}), /没有审图页/);
    assert.ok(!fs.existsSync(f.file));
  } finally {f.cleanup();}
});

test('队列：charList 按给出顺序排列并去重，只保留有审图页的字，报出缺图的字', () => {
  const images = [{char: '一'}, {char: '世'}, {char: '卡'}];
  assert.deepEqual(selectQueue(images, '卡一卡'), {images: [{char: '卡'}, {char: '一'}], missing: []});
  assert.deepEqual(selectQueue(images, '木卡'), {images: [{char: '卡'}], missing: ['木']});
  assert.deepEqual(selectQueue(images, '木'), {images: [], missing: ['木']});
  assert.deepEqual(selectQueue(images, ''), {images, missing: []});
  assert.deepEqual(selectQueue(images, undefined), {images, missing: []});
});

test('起始位置：char → 该字（不在队列则忽略）；page → 该页首张；都不给 → 第一张未判的；全部判过或空队列 → 第一张', () => {
  const images = Array.from({length: 45}, (_, i) => ({char: String(i)}));
  const reviews = {0: {}, 1: {}, 2: {}};
  assert.equal(startIndex(images, reviews, {char: '7'}), 7);
  assert.equal(startIndex(images, reviews, {char: '不在队列'}), 3);
  assert.equal(startIndex(images, reviews, {page: '3'}), 2 * PAGE);
  assert.equal(startIndex(images, reviews, {page: '99'}), 44);
  assert.equal(startIndex(images, {}, {}), 0);
  assert.equal(startIndex(images, Object.fromEntries(images.map(image => [image.char, {}])), {}), 0);
  assert.equal(startIndex([], {}, {char: '一', page: '2'}), 0);
});

async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => {probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve);});
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

test('HTTP：清单、审图页 ETag 协商、POST 须带 Origin、无效请求 400、写入落到 human-review.json', async () => {
  const f = fixture(), port = await freePort(), base = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, ['app/server/index.mjs'], {cwd: root, env: {...process.env, PORT: String(port), DATA_DIR: f.dir}, stdio: ['ignore', 'pipe', 'pipe']});
  const call = async (route, body, headers = {}) => {
    const response = await fetch(base + route, body === undefined ? {headers} : {method: 'POST', headers: {'Content-Type': 'application/json', Origin: base, ...headers}, body: JSON.stringify(body)});
    const text = await response.text();
    return {status: response.status, headers: response.headers, text, value: response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null};
  };
  try {
    await new Promise((resolve, reject) => {child.once('error', reject); child.once('exit', code => reject(Error('服务提前退出 ' + code))); child.stdout.once('data', resolve);});
    const list = await call('/api/quick-review');
    assert.equal(list.status, 200);
    assert.deepEqual(list.value.images.map(image => image.char), ['一', '世', '卡']);
    assert.deepEqual(list.value.counts, {total: 3, judged: 0, pass: 0, fail: 0});

    const image = await call('/api/quick-review/image/' + codeOf('卡') + '.png');
    assert.equal(image.status, 200);
    assert.equal(image.headers.get('content-type'), 'image/png');
    assert.equal(image.headers.get('cache-control'), 'no-cache');
    assert.equal(image.text, f.bytes['卡']);
    const etag = image.headers.get('etag');
    assert.equal(etag, `"${Buffer.byteLength(f.bytes["卡"])}-${Math.floor(fs.statSync(path.join(f.imageDir, codeOf('卡') + '.png')).mtimeMs)}"`);
    assert.equal((await call('/api/quick-review/image/' + codeOf('卡') + '.png', undefined, {'If-None-Match': etag})).status, 304);
    assert.equal((await call('/api/quick-review/image/ffffff.png')).status, 404);
    assert.equal((await call('/api/quick-review/image/..%2F..%2Fpackage.json')).status, 404);

    assert.equal((await call('/api/quick-review', {char: '卡', decision: 'pass'}, {Origin: 'http://invalid.example'})).status, 403);
    assert.ok(!fs.existsSync(f.file));
    assert.equal((await call('/api/quick-review', {char: '卡', decision: 'maybe'})).status, 400);
    assert.equal((await call('/api/quick-review', {char: '木', decision: 'pass'})).status, 400);
    const saved = await call('/api/quick-review', {char: '卡', decision: 'pass'});
    assert.equal(saved.status, 200);
    assert.equal(saved.value.image_sha256, sha256(f.bytes['卡']));
    assert.deepEqual(saved.value.counts, {total: 3, judged: 1, pass: 1, fail: 0});
    assert.equal(JSON.parse(fs.readFileSync(f.file, 'utf8')).reviews['卡'].decision, 'pass');
    const after = await call('/api/quick-review');
    assert.equal(after.value.reviews['卡'].decision, 'pass');
    assert.deepEqual(after.value.counts, {total: 3, judged: 1, pass: 1, fail: 0});
  } finally {child.kill(); f.cleanup();}
});
