// 笔名抽审的覆盖（OpenSpec folded-stroke-median-sampling）：读 data/hand-medians/<字>.json 里的保存标准（strokes）与看过记录（looked），
// 按走势类统计哪些类有记录、哪些还没有，并给出「下一个没看过的样例」。看过记录带当时中线的走势签名，与这一笔在索引里现在的签名不同就不算
// （走势变了，需重看）。只读，不重量手画的中线；走势页（app/server/stroke-trends.mjs）与取样清单（scripts/production/sampling-list.mjs）共用。
import fs from 'node:fs';
import path from 'node:path';
import {byCodePoint} from './stroke-trends-index.mjs';

export const HAND_SCHEMA = 'hand-median-v1';
export const SAVED = '保存', LOOKED = '看过', STALE = '看过但走势变了', UNSEEN = '没看';
export const keyOf = (char, stroke) => `${char}#${stroke}`;

// data/hand-medians/ → {saved: Set<「字#笔号」>, looked: Map<「字#笔号」, {sig, at, feature}>}；文件不是这个格式、条目没有笔号的不算
export function readHandRecords(dataDir) {
  const saved = new Set(), looked = new Map(), folder = path.join(dataDir, 'hand-medians');
  if (!fs.existsSync(folder)) return {saved, looked};
  for (const f of fs.readdirSync(folder)) {
    if (!f.endsWith('.json')) continue;
    let d = null;
    try { d = JSON.parse(fs.readFileSync(path.join(folder, f), 'utf8')); } catch { /* 写到一半的文件不要 */ }
    if (d?.schema !== HAND_SCHEMA) continue;
    const char = d.char ?? f.slice(0, -5);
    for (const s of Array.isArray(d.strokes) ? d.strokes : []) if (Number.isInteger(s?.stroke)) saved.add(keyOf(char, s.stroke));
    for (const l of Array.isArray(d.looked) ? d.looked : []) if (Number.isInteger(l?.stroke)) looked.set(keyOf(char, l.stroke), {sig: l.sig ?? null, at: l.at ?? null, feature: l.feature ?? null});
  }
  return {saved, looked};
}

// 一笔的状态：保存优先；看过记录的签名要与它现在的签名相同才算看过
export function entryStatus(entry, hand) {
  const k = keyOf(entry.char, entry.stroke);
  if (hand.saved.has(k)) return SAVED;
  const l = hand.looked.get(k);
  return !l ? UNSEEN : l.sig === entry.sig ? LOOKED : STALE;
}

// 类里的笔先按字（码点）、再按笔号
export const sampleOrder = (a, b) => byCodePoint(a.char, b.char) || a.stroke - b.stroke;

// 给一个笔名下的类（[{key, sig, entries: [{char, stroke, sig}]}]）补上标记与覆盖数，并定「下一个没看过的样例」：
// 先取没有任何看过或保存记录的类里最少见的一类（同样少时按 key 的字符串顺序），再按码点顺序取第一个样例
export function withCoverage(classes, hand) {
  const marked = classes.map(c => {
    const marks = c.entries.map(e => ({e, status: entryStatus(e, hand)}));
    const of = status => marks.filter(m => m.status === status).map(m => `${m.e.char}${m.e.stroke}`);
    const saved = of(SAVED), looked = of(LOOKED);
    return {...c, entries: c.entries.map(e => ({...e, status: entryStatus(e, hand)})), saved, looked, stale: of(STALE), covered: saved.length > 0 || looked.length > 0};
  });
  const uncovered = marked.filter(c => !c.covered).sort((a, b) => a.entries.length - b.entries.length || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const first = uncovered[0]?.entries.slice().sort(sampleOrder)[0] ?? null;
  return {classes: marked, classCount: marked.length, savedCount: marked.filter(c => c.saved.length).length, lookedCount: marked.filter(c => c.looked.length).length,
    coveredCount: marked.filter(c => c.covered).length, allCovered: uncovered.length === 0 && marked.length > 0,
    next: first ? {char: first.char, stroke: first.stroke, sig: first.sig} : null};
}
