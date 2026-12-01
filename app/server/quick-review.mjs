// 快速审查（/quick-review）：按 data/ai-screen 里的审图页 PNG（<码点>.png）逐张做人工判定，
// 每次 y／n 立即写入 data/ai-screen/human-review.json。记录绑的是判定时看到的那张图（image_sha256）；
// 同一字改判时覆盖并保留 history。这里不动 reviews／reviewed，也不参与 accepted()／canApprove。
import fs from 'node:fs';
import path from 'node:path';

const FILE = 'human-review.json';
const PREFIX = '/api/quick-review/image/';
const codePattern = /^[0-9a-f]{1,6}$/;
const DECISIONS = ['pass', 'fail'];

export function createQuickReview({dir, catalog, read, write, hash}) {
  const imageDir = path.join(dir, 'ai-screen');
  const file = path.join(imageDir, FILE);
  const order = new Map(Object.keys(catalog.characters).map((char, i) => [char, i]));

  function load() {
    const data = read(file);
    return data && typeof data === 'object' && data.reviews && typeof data.reviews === 'object' ? data : {schema: 1, updated_at: null, reviews: {}};
  }

  // 只认 <码点>.png；按字表顺序排列，目录外的字排在最后。
  function images() {
    if (!fs.existsSync(imageDir)) return [];
    return fs.readdirSync(imageDir)
      .filter(name => name.endsWith('.png') && codePattern.test(name.slice(0, -4)))
      .map(name => {
        const code = name.slice(0, -4), char = String.fromCodePoint(parseInt(code, 16)), stat = fs.statSync(path.join(imageDir, name));
        return {code, char, file: name, size: stat.size, mtime: Math.floor(stat.mtimeMs), tier: catalog.characters[char]?.tier || 0};
      })
      .sort((a, b) => (order.get(a.char) ?? order.size) - (order.get(b.char) ?? order.size) || a.code.localeCompare(b.code));
  }

  function list() {
    const data = load(), list_ = images();
    const counts = {total: list_.length, judged: 0, pass: 0, fail: 0};
    for (const image of list_) {
      const entry = data.reviews[image.char];
      if (!entry) continue;
      counts.judged++;
      if (entry.decision === 'pass') counts.pass++;
      else if (entry.decision === 'fail') counts.fail++;
    }
    return {file: FILE, updated_at: data.updated_at, images: list_, reviews: data.reviews, counts};
  }

  function record(body) {
    if (!body || typeof body !== 'object' || !DECISIONS.includes(body.decision)) throw Error('判定无效（pass／fail）');
    const chars = typeof body.char === 'string' ? [...body.char] : [];
    if (chars.length !== 1) throw Error('未知字符');
    const char = chars[0], code = char.codePointAt(0).toString(16), name = code + '.png';
    if (!fs.existsSync(path.join(imageDir, name))) throw Error(`「${char}」没有审图页`);
    const bytes = fs.readFileSync(path.join(imageDir, name));
    const data = load(), now = new Date().toISOString(), previous = data.reviews[char];
    const entry = {code, image: name, image_sha256: hash(bytes), decision: body.decision, at: now};
    if (previous?.decision && previous.decision !== body.decision) entry.history = [...(previous.history || []), {decision: previous.decision, at: previous.at}];
    else if (previous?.history) entry.history = previous.history;
    data.schema = 1;
    data.updated_at = now;
    data.reviews[char] = entry;
    fs.mkdirSync(imageDir, {recursive: true});
    write(file, data);
    const counts = {total: 0, judged: 0, pass: 0, fail: 0};
    for (const image of images()) {
      counts.total++;
      const current = data.reviews[image.char];
      if (!current) continue;
      counts.judged++;
      if (current.decision === 'pass') counts.pass++;
      else if (current.decision === 'fail') counts.fail++;
    }
    return {char, ...entry, counts};
  }

  // 审图页文件：ETag 取「大小－修改时间」，浏览器带 If-None-Match 时回 304；图重新生成后自然失效。
  function serve(route, req, res) {
    const code = route.endsWith('.png') ? route.slice(0, -4) : '';
    const target = codePattern.test(code) ? path.join(imageDir, code + '.png') : '';
    if (!target || !fs.existsSync(target)) {res.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'}); res.end('Not found'); return;}
    const bytes = fs.readFileSync(target), etag = `"${bytes.length}-${Math.floor(fs.statSync(target).mtimeMs)}"`;
    if (req.headers['if-none-match'] === etag) {res.writeHead(304, {'ETag': etag, 'Cache-Control': 'no-cache'}); res.end(); return;}
    res.writeHead(200, {'Content-Type': 'image/png', 'Content-Length': bytes.length, 'Cache-Control': 'no-cache', 'ETag': etag});
    res.end(bytes);
  }

  return {list, record, serve, file, imageDir, prefix: PREFIX};
}
