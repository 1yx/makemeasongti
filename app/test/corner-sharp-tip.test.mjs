// 拐角与接头（outline-median.mjs，design D20，用户 2026-12-13 保存 邢 第 5 笔）：
//  ① 没有折角衬线边、拐角外侧是尖角（两条平直的外侧边直接相交）时不切角，中线经过拐角——邢 5、帮 5 的撇接弯：
//     相对手画偏差 ≤ 3，手画的拐角点离中线 ≤ 3（原先按角平分线切角，邢 5 偏 6.6、帮 5 偏 7.6）；
//  ② 外侧是圆角的（竖弯钩的竖接横段：匜 4、腕 12）照旧沿角平分线切角，拐角附近相对手画偏差 ≤ 2。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {outlineMedian, outlineMedianForStroke, resampleN} from '../lib/bridges/outline-median.mjs';

const data = fileURLToPath(new URL('../../data/', import.meta.url));
const read = f => JSON.parse(fs.readFileSync(path.join(data, f), 'utf8'));
const toLine = (p, line) => Math.min(...line.slice(1).map((b, i) => { const a = line[i], ab = [b[0] - a[0], b[1] - a[1]], l2 = ab[0] ** 2 + ab[1] ** 2 || 1; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / l2)); return Math.hypot(p[0] - a[0] - t * ab[0], p[1] - a[1] - t * ab[1]); }));
const deviation = (line, hand) => Math.max(...resampleN(line, 16).map(p => toLine(p, hand)), ...hand.map(p => toLine(p, line)));
const handOf = (char, k) => read(`hand-medians/${char}.json`).strokes.find(s => s.stroke === k).points;
const nameOf = (char, k) => read('catalog.json').characters[char].sequence[k - 1][0];

test('拐角外侧是尖角时中线经过拐角，不切角', () => {
  const rows = [];
  for (const [char, k, corner] of [['邢', 5, [786.1, 468.5]], ['帮', 5, [787, 625]]]) {
    const g = read(`reviewed/${char}.json`), name = nameOf(char, k), hand = handOf(char, k);
    const full = outlineMedian(g.strokes[k - 1], name, {direction: {start: g.medians[k - 1][0]}});
    const sharp = full.notes.filter(n => n.includes('拐角外侧是尖角'));
    assert.equal(sharp.length, 1, `${char}${k} ${name} 应有一处拐角按「外侧是尖角」经过拐角：${full.notes.join('；')}`);
    const gated = outlineMedianForStroke(g.strokes[k - 1], name, g.medians[k - 1]);
    assert.ok(gated.line, `${char}${k} ${name} 没过门禁：${gated.reason}`);
    const dev = deviation(gated.line, hand), toCorner = toLine(corner, gated.line);
    rows.push(`${char}${k}${name} 偏 ${dev.toFixed(1)}、拐角点离中线 ${toCorner.toFixed(1)}`);
    assert.ok(toCorner <= 3, `${char}${k} ${name} 的中线没经过拐角 ${corner}（离 ${toCorner.toFixed(1)} > 3）`);
    assert.ok(dev <= 3, `${char}${k} ${name} 相对手画中线偏 ${dev.toFixed(1)}（>3）`);
  }
  console.log('尖角拐角：' + rows.join('、'));
});

test('拐角外侧是圆角时照旧沿角平分线切角', () => {
  const rows = [];
  for (const [char, k] of [['匜', 4], ['腕', 12]]) {
    const g = read(`reviewed/${char}.json`), name = nameOf(char, k), hand = handOf(char, k);
    const full = outlineMedian(g.strokes[k - 1], name, {direction: {start: g.medians[k - 1][0]}});
    const bisector = full.notes.filter(n => n.includes('拐角切角') && n.includes('角平分线'));
    assert.equal(bisector.length, 1, `${char}${k} ${name} 应有一处拐角按角平分线切角：${full.notes.join('；')}`);
    assert.equal(full.notes.filter(n => n.includes('拐角外侧是尖角')).length, 0, `${char}${k} ${name} 的拐角外侧是圆角，不该当成尖角`);
    const gated = outlineMedianForStroke(g.strokes[k - 1], name, g.medians[k - 1]);
    assert.ok(gated.line, `${char}${k} ${name} 没过门禁：${gated.reason}`);
    // 只看拐角附近（交点 50 内的手画点）：匜 4 的钩尖另有 6 的差，不在这条规则里
    const P = /交点 (-?\d+),(-?\d+)/.exec(bisector[0]).slice(1).map(Number);
    const near = hand.filter(p => Math.hypot(p[0] - P[0], p[1] - P[1]) <= 50);
    const dev = Math.max(...near.map(p => toLine(p, gated.line)));
    rows.push(`${char}${k}${name} 拐角附近偏 ${dev.toFixed(1)}`);
    assert.ok(dev <= 2, `${char}${k} ${name} 拐角附近相对手画中线偏 ${dev.toFixed(1)}（>2）`);
  }
  console.log('圆角拐角：' + rows.join('、'));
});
