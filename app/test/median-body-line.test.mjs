// 横与撇折的折腿离开笔身中线时按笔身中线走（outline-median.mjs，design D21，用户 2026-12-13 保存 蜒 9、辍 2）：
//  ① 纯横：并进来的别笔尾巴搭在横身上方鼓成一块，最长路径沿横身走、块下的截面中点却被抬进块里——量出的中线离开笔身中线超过 0.8 倍笔身厚、
//     下缘平的那一段铺满区域时，按笔身中线走到两头（蜒 9 相对手画 ≤ 6）；上扬的横（耶 6）下缘不铺满，不换，仍是斜的；
//  ② 撇折的折腿：宽度一站站只涨一成多地鼓上去再回落（过不了并笔区的突变门槛），腿被当成曲线、中线翘进那块墨里——按块外笔身站的中点再判一次直线
//     （辍 2 相对手画 ≤ 5）；东 2 一族折腿右端的尖同样压平；纟 一族渐细的提（系 2）不在此列；
//  ③ 撇点的收端带脚：补圆头尾巴时走向不转、沿腿末端的走向走到出墨迹处（屡 10、她 1、女 1 相对手画 ≤ 7）；捺的尾巴照旧跟着弯（穆 5）；
//  ④ 竖弯钩的横段末尾并进钩里的测站不取（七 2 ≤ 1.5、泡 8 ≤ 2）；横折钩、横撇弯钩不变。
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
const product = (char, k) => ({strokes: read(`reviewed/${char}.json`).strokes[k - 1], medians: read(`reviewed/${char}.json`).medians[k - 1]});
const hand = (char, k) => read(`hand-medians/${char}.json`).strokes.find(s => s.stroke === k).points;

test('横离开笔身中线时按笔身中线走；上扬的横不换', () => {
  const yan = product('蜒', 9), full = outlineMedian(yan.strokes, '横');
  assert.ok(full.notes.some(n => n.startsWith('量出的中线离开笔身中线')), `蜒 9 应按笔身中线走：${full.notes.join('；')}`);
  const gated = outlineMedianForStroke(yan.strokes, '横', yan.medians);
  assert.ok(gated.line, `蜒 9 没过门禁：${gated.reason}`);
  const dev = deviation(gated.line, hand('蜒', 9));
  assert.ok(dev <= 6, `蜒 9 相对手画中线偏 ${dev.toFixed(1)}（>6）`);
  const ye = outlineMedian(product('耶', 6).strokes, '横');
  assert.ok(!ye.notes.some(n => n.startsWith('量出的中线离开笔身中线')), '耶 6 是上扬的横，不该按水平线走');
  const ys = ye.points.map(p => p[1]);
  assert.ok(Math.max(...ys) - Math.min(...ys) > 40, `耶 6 的中线应仍是斜的（高差 ${Math.round(Math.max(...ys) - Math.min(...ys))}）`);
  console.log(`蜒 9 偏 ${dev.toFixed(1)}；耶 6 高差 ${Math.round(Math.max(...ys) - Math.min(...ys))}`);
});

test('撇折的折腿中途鼓出去、末端回到线上时按直线量', () => {
  for (const [char, k, limit] of [['辍', 2, 5], ['东', 2, null]]) {
    const g = product(char, k), full = outlineMedian(g.strokes, '撇折');
    const leg = full.legs.at(-1);
    assert.ok(leg?.line, `${char}${k} 的折腿应量成直线：${full.notes.join('；')}`);
    const pts = full.points, tail = pts.filter(p => p[0] > Math.min(...pts.map(q => q[0])) + 0.5 * (Math.max(...pts.map(q => q[0])) - Math.min(...pts.map(q => q[0]))));
    const spread = Math.max(...tail.map(p => p[1])) - Math.min(...tail.map(p => p[1]));
    assert.ok(spread <= 4, `${char}${k} 折腿（右半）应是一路平的（高差 ${spread.toFixed(1)}）`);
    if (limit) { const gated = outlineMedianForStroke(g.strokes, '撇折', g.medians); const dev = deviation(gated.line, hand(char, k)); assert.ok(dev <= limit, `${char}${k} 相对手画中线偏 ${dev.toFixed(1)}（>${limit}）`); console.log(`${char}${k} 偏 ${dev.toFixed(1)}；`); }
  }
  const xi = outlineMedian(product('系', 2).strokes, '撇折');
  assert.ok(!xi.legs.at(-1)?.line, '系 2 的折是渐细的提，不该按直线量');
});

// 撇点的点收笔处带脚（下缘先平了、末端鼓成圆头），补圆头尾巴时每一步的截面中点被平直的下缘带偏，走向一路偏到水平（屡 10 末段朝右走）；
// 捺脚的规则管不到它（宽度没塌下去），尾巴也不是笔画自己的弯（穆 5 捺的尾巴真会弯，照旧）。撇点的收端走向不转，沿腿末端的走向走到出墨迹处。
test('撇点的收端沿腿末端的走向走到出墨迹处', () => {
  for (const [char, k, limit] of [['屡', 10, 7], ['她', 1, 7], ['女', 1, 6]]) {
    const g = product(char, k), gated = outlineMedianForStroke(g.strokes, '撇点', g.medians);
    assert.ok(gated.line, `${char}${k} 没过门禁：${gated.reason}`);
    const dev = deviation(gated.line, hand(char, k));
    assert.ok(dev <= limit, `${char}${k} 相对手画中线偏 ${dev.toFixed(1)}（>${limit}）`);
  }
  const mu = outlineMedianForStroke(product('穆', 5).strokes, '捺', product('穆', 5).medians);
  assert.ok(deviation(mu.line, hand('穆', 5)) <= 8.1, `穆 5 捺的尾巴照旧跟着弯（偏 ${deviation(mu.line, hand('穆', 5)).toFixed(1)}）`);
});

// 弯接钩（D24，用户 2026-12-13 保存 七 2）：竖弯钩的横段末尾几站并进了钩的墨、宽度一站站涨上去，中点被带高；这些站不取，接头照旧走骨架弧。
// 只管横段朝右走到头、钩从右端往上挑这一种（竖弯钩、横折弯钩）；横折钩的竖接钩、阝 的横撇弯钩不变。
test('弯接钩：横段末尾并进钩里的测站不取', () => {
  for (const [char, k, limit] of [['七', 2, 1.5], ['泡', 8, 2]]) {
    const g = product(char, k), full = outlineMedian(g.strokes, '竖弯钩');
    assert.ok(full.notes.some(n => n.startsWith('弯接钩：横段末')), `${char}${k} 应去掉并进钩里的测站：${full.notes.join('；')}`);
    const gated = outlineMedianForStroke(g.strokes, '竖弯钩', g.medians);
    const dev = deviation(gated.line, hand(char, k));
    assert.ok(dev <= limit, `${char}${k} 相对手画中线偏 ${dev.toFixed(1)}（>${limit}）`);
  }
  // 横折钩（竖接钩）与 阝 的横撇弯钩（横段朝左、钩朝左上）不在此列
  for (const [char, k, feature] of [['编', 9, '横折钩'], ['邦', 5, '横撇弯钩']]) {
    const full = outlineMedian(product(char, k).strokes, feature);
    assert.ok(!full.notes.some(n => n.startsWith('弯接钩：横段末')), `${char}${k} ${feature} 不该按弯接钩处理`);
  }
});
