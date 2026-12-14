// 笔名抽审的覆盖（OpenSpec folded-stroke-median-sampling）：读 data/hand-medians/<字>.json 里的保存标准（strokes）与看过记录（looked），
// 按走势类统计哪些类有记录、哪些还没有，并给出「下一个没看过的样例」。看过记录带当时中线的走势签名，与这一笔在索引里现在的签名不同就不算
// （走势变了，需重看）。抽审的样例只取人工确认过的字的笔：字没有人工确认（验收记录是 needs_review、skipped 或没有记录）的笔多半个字的切分桥本身就有问题，
// 中线规则管不了，标成「字未确认」，不计入覆盖、不当下一个；只有这种笔的类记为「等字确认」，不碍这个笔名抽审完成（用户 2026-12-12 定）。
// 只读，不重量手画的中线；走势页（app/server/stroke-trends.mjs）与取样清单（scripts/production/sampling-list.mjs）共用。
import fs from 'node:fs';
import path from 'node:path';
import {byCodePoint} from './stroke-trends-index.mjs';

export const HAND_SCHEMA = 'hand-median-v1';
export const SAVED = '保存', LOOKED = '看过', STALE = '看过但走势变了', UNSEEN = '没看', BLOCKED = '字未确认';
export const keyOf = (char, stroke) => `${char}#${stroke}`;

// data/hand-medians/ → {saved: Set<「字#笔号」>, looked: Map<「字#笔号」, {sig, at, feature}>, outer: Set<「字#笔号」>}；文件不是这个格式、条目没有笔号的不算
export function readHandRecords(dataDir) {
  const saved = new Set(), looked = new Map(), outer = new Set(), folder = path.join(dataDir, 'hand-medians');
  if (!fs.existsSync(folder)) return {saved, looked, outer};
  for (const f of fs.readdirSync(folder)) {
    if (!f.endsWith('.json')) continue;
    let d = null;
    try { d = JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8')); } catch { /* 写到一半的文件不要 */ }
    if (d?.schema !== HAND_SCHEMA) continue;
    const char = d.char ?? f.slice(0, -5);
    for (const s of Array.isArray(d.strokes) ? d.strokes : []) if (Number.isInteger(s?.stroke)) saved.add(keyOf(char, s.stroke));
    for (const l of Array.isArray(d.looked) ? d.looked : []) if (Number.isInteger(l?.stroke)) looked.set(keyOf(char, l.stroke), {sig: l.sig ?? null, at: l.at ?? null, feature: l.feature ?? null});
    for (const o of Array.isArray(d.outer_edges) ? d.outer_edges : []) if (Number.isInteger(o?.stroke) && Array.isArray(o?.runs) && o.runs.length) outer.add(keyOf(char, o.stroke));
  }
  return {saved, looked, outer};
}

// 人工确认过的：<数据目录>/reviews/<码点十六进制>.json 的决定是 reviewed_pass 或 automatic_pass且带确认（confirmed）；其余（needs_review、skipped、没有记录）不算
export const PASS_DECISIONS = new Set(['reviewed_pass', 'automatic_pass']);
export function readPassingChars(dataDir) {
  const passing = new Set(), folder = path.join(dataDir, 'reviews');
  if (!fs.existsSync(folder)) return passing;
  for (const f of fs.readdirSync(folder)) {
    if (!f.endsWith('.json')) continue;
    let d = null;
    try { d = JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8')); } catch { /* 写到一半的文件不要 */ }
    if (!PASS_DECISIONS.has(d?.decision) || d?.confirmed !== true) continue;
    // 文件名是码点的十六进制（服务端的命名），记录里没写 char 时按它还原；既没写 char、文件名也不是码点的不算
    if (typeof d.char === 'string' && d.char) passing.add(d.char);
    else if (/^[0-9a-f]{1,6}\.json$/.test(f)) passing.add(String.fromCodePoint(parseInt(f.slice(0, -5), 16)));
  }
  return passing;
}

// 一笔的状态：保存优先；看过记录的签名要与它现在的签名相同才算看过；没有记录而字没有人工确认的，标成字未确认
export function entryStatus(entry, hand, passing = null) {
  const k = keyOf(entry.char, entry.stroke);
  if (hand.saved.has(k)) return SAVED;
  const l = hand.looked.get(k);
  if (l) return l.sig === entry.sig ? LOOKED : STALE;
  return passing && !passing.has(entry.char) ? BLOCKED : UNSEEN;
}
const isOpen = (entry, passing) => !passing || passing.has(entry.char);

// 类里的笔先按字（码点）、再按笔号
export const sampleOrder = (a, b) => byCodePoint(a.char, b.char) || a.stroke - b.stroke;

// 分类键用于抽样；每笔自己的 sig 仍用于判断看过记录是否过期。
export function automaticClasses(name, sigs = {}) {
  return Object.entries(sigs).map(([structure, list]) => ({
    key: structure, sig: structure,
    entries: list.map(([char, stroke, sig, encoded]) => ({
      char, stroke, sig: sig ?? structure, structure, shape: encoded && Buffer.from(encoded, 'base64'),
    })).sort(sampleOrder),
  }));
}

const radius = 0.05;
function shapeDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < 100; i += 4) {
    sum += Math.hypot(a.readInt16LE(i) - b.readInt16LE(i), a.readInt16LE(i + 2) - b.readInt16LE(i + 2));
  }
  return sum / 250000;
}

// 按最远点依次挑代表笔；实际覆盖只使用有效的人工记录。
function sampleClass(entries, limit) {
  const open = entries.filter(e => e.open).sort(sampleOrder);
  const anchors = open.filter(e => e.status === SAVED || e.status === LOOKED);
  const candidates = open.filter(e => e.status === UNSEEN || e.status === STALE)
    .map(e => ({e, nearest: Infinity}));
  function addAnchor(anchor) {
    for (const p of candidates) {
      if (anchor.structure !== p.e.structure || !p.e.shape || !anchor.shape) continue;
      p.nearest = Math.min(p.nearest, shapeDistance(p.e.shape, anchor.shape));
    }
  }
  for (const e of anchors) addAnchor(e);
  const suggestions = [];
  let next = null, distance = 0;
  while (suggestions.length < limit && candidates.length) {
    let best = 0;
    for (let i = 1; i < candidates.length; i++) if (candidates[i].nearest > candidates[best].nearest) best = i;
    const {e, nearest} = candidates[best];
    if (nearest <= radius) break;
    candidates.splice(best, 1);
    if (!suggestions.length) { next = e; distance = nearest; }
    suggestions.push(e);
    addAnchor(e);
  }
  return {next, distance, suggestions};
}

// 给一个笔名下的类（[{key, sig, entries: [{char, stroke, sig}]}]）补上标记与覆盖数，并定「下一个没看过的样例」：
// 先取没有任何看过或保存记录的类里最少见的一类（同样少时按 key 的字符串顺序），再按码点顺序取第一个样例。
// passing（字通过了验收的集合，缺省 null ＝ 不看字的验收）给了的时候：字没有人工确认的笔不当下一个；只有这种笔、又没有记录的类记 pending（等字确认），不算在「全部看过」里
export function withCoverage(classes, hand, {passing = null, sampleLimit = 1} = {}) {
  const marked = classes.map(c => {
    const entries = c.entries.map(e => ({...e, status: entryStatus(e, hand, passing), open: isOpen(e, passing)}));
    const of = status => entries.filter(e => e.status === status).map(e => `${e.char}${e.stroke}`);
    const saved = of(SAVED), looked = of(LOOKED);
    return {...c, entries, saved, looked, blocked: of(BLOCKED), stale: of(STALE),
      pending: !entries.some(e => e.open) && !saved.length && !looked.length};
  });
  let first = null, farthest = -1;
  for (const c of marked.slice().sort((a, b) => a.entries.length - b.entries.length || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))) {
    const sampled = sampleClass(c.entries, Math.max(1, sampleLimit));
    c.suggestions = sampled.suggestions;
    c.covered = !sampled.next && !c.pending && c.entries.some(e => e.open);
    if (sampled.next && sampled.distance > farthest) {
      first = sampled.next;
      farthest = sampled.distance;
    }
  }
  return {classes: marked, classCount: marked.length, savedCount: marked.filter(c => c.saved.length).length, lookedCount: marked.filter(c => c.looked.length).length,
    coveredCount: marked.filter(c => c.covered).length, pendingCount: marked.filter(c => c.pending).length, blockedCount: marked.reduce((n, c) => n + c.blocked.length, 0),
    allCovered: !first && marked.some(c => c.covered),
    next: first ? {char: first.char, stroke: first.stroke, sig: first.sig} : null};
}
