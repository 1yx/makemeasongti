// 区域鼓包见证（outline-median.mjs 的 profile 与 regionBulgeWitness）：中线能不能解释自己那笔的区域。
//  ① 绿 的自动候选（fixtures/lv-7eff-candidate-18ad9851.json）：桥经 pinch 点切成 O–B、B–F，竖钩顶上的三角归了第 6 笔横——第 6 笔沿中线下侧半宽 15→37→15（s=44–53%），
//     见证恰报一处；第 5 笔横、第 11 笔捺不报；第 7 笔竖钩的钩腿记明不量；右端衬线三角（s=81–100% 升到 88）不报
//  ② 剖面随缓存：同参两次调用的结果 JSON 逐字节相同
//  ③ 折笔在腿交界与端帽处不报（练 1 撇折、练 6 横折钩、紫 6 竖弯钩）；在干净横的轮廓上贴一块三角就报
//  ④ 算不出中线的笔没有剖面、没有见证
//  ⑤ 已验收字群（data/reviews 带 median_refresh 的字）单腿笔名零命中——已查明的切口缺陷除外（KNOWN_CUT_DEFECTS；资 第 2 笔曾列其中，后查明是提的起笔瓣而非缺陷，D17 后不再报）
//  ⑥ 横收笔的鳞（衬线）不报：直线腿的应有半宽按笔身站取，横腿两端贴着端点的上侧加宽进端点留边（绽 第 9 笔横、暝 第 6 笔横钩）；
//     候选 reasons 里残留的 region_bulge 不再自带阻断
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {outlineMedianForStroke, OUTLINE_MEDIAN_VERSION} from '../lib/bridges/outline-median.mjs';
import {outlineMedianPass} from '../lib/bridges/generate.mjs';
import {judgeAcceptance} from '../lib/bridges/acceptance-judgment.mjs';

const data = fileURLToPath(new URL('../../data/', import.meta.url));
const catalog = JSON.parse(fs.readFileSync(path.join(data, 'catalog.json'), 'utf8')).characters;
const lv = JSON.parse(fs.readFileSync(new URL('./fixtures/lv-7eff-candidate-18ad9851.json', import.meta.url), 'utf8'));
const singleLeg = feature => !/[折钩弯]|横撇|撇点/.test(feature);

function reviewed(char, k) {
  const file = path.join(data, 'reviewed', `${char}.json`);
  assert.ok(fs.existsSync(file), `${char} 不在已验收产物里`);
  const g = JSON.parse(fs.readFileSync(file, 'utf8'));
  return {path: g.strokes[k - 1], median: g.medians[k - 1], feature: catalog[char].sequence[k - 1][0]};
}

test('夹具：绿 的候选仍是 machine_pass，桥为 O–B 与 B–F 两条', () => {
  assert.equal(lv.char, '绿');
  assert.equal(lv.status, 'machine_pass');
  const key = p => p.map(v => v.toFixed(1)).join(',');
  const ends = lv.bridges.map(b => b.map(key));
  assert.ok(ends.some(b => b.includes('669.7,439.3') && b.includes('606.2,461.8')), 'O–B');
  assert.ok(ends.some(b => b.includes('669.7,439.3') && b.includes('679.9,461.8')), 'B–F');
});

test('剖面：绿 第 6 笔横只有一条腿，44–53% 的测站截面宽 32–56（下侧鼓出），其余 31；随缓存逐字节相同', () => {
  const feature = catalog['绿'].sequence[5][0];
  const first = outlineMedianForStroke(lv.glyph.strokes[5], feature, lv.glyph.medians[5]);
  assert.equal(first.reason, null);
  assert.equal(first.profile.legs.length, 1);
  const S = first.profile.legs[0].stations;
  assert.ok(S.length >= 90, `测站数 ${S.length}`);
  const at = pct => S[Math.round(pct / 100 * (S.length - 1))];
  const full = s => Math.hypot(s.outer[0] - s.inner[0], s.outer[1] - s.inner[1]);
  for (const pct of [10, 20, 30, 60, 70]) assert.ok(Math.abs(full(at(pct)) - 31) <= 2, `${pct}% 截面宽 ${full(at(pct)).toFixed(1)}`);
  const bump = [44, 47, 50].map(pct => full(at(pct)));
  assert.ok(bump[0] >= 32 && bump[2] >= 45 && bump.every(w => w <= 56), `鼓包处截面宽 ${bump.map(w => w.toFixed(0))}`);
  assert.equal(full(at(53)), 31);
  const second = outlineMedianForStroke(lv.glyph.strokes[5], feature, lv.glyph.medians[5]);
  assert.equal(JSON.stringify(second), JSON.stringify(first));
});

test('见证：绿 第 6 笔恰一处鼓包（腿 1、约 50%、下侧、半宽 35 以上、笔身 15），第 5 笔横与第 11 笔捺不报，第 7 笔的钩腿记明', () => {
  const seq = catalog['绿'].sequence.map(s => s[0]);
  const w6 = outlineMedianForStroke(lv.glyph.strokes[5], seq[5], lv.glyph.medians[5]).witness;
  assert.equal(w6.bulges.length, 1, JSON.stringify(w6.bulges));
  const [b] = w6.bulges;
  assert.equal(b.leg, 1);
  assert.ok(b.s >= 44 && b.s <= 53, `s=${b.s}`);
  assert.equal(b.side, '下侧');
  assert.ok(b.h >= 33 && b.h <= 40 && b.base >= 14 && b.base <= 17, JSON.stringify(b));
  assert.equal(w6.hot.length, 1);
  assert.equal(w6.band.outer.length, w6.band.inner.length);
  for (const k of [4, 10]) assert.deepEqual(outlineMedianForStroke(lv.glyph.strokes[k], seq[k], lv.glyph.medians[k]).witness.bulges, [], seq[k]);
  const w7 = outlineMedianForStroke(lv.glyph.strokes[6], seq[6], lv.glyph.medians[6]).witness;
  assert.deepEqual(w7.bulges, []);
  assert.ok(w7.short.some(s => s.reason === '钩腿'), JSON.stringify(w7.short));
});

test('折笔在腿交界与端帽处不报：练 1 撇折、练 6 横折钩、紫 6 竖弯钩；干净的撇（练 7）不报', () => {
  for (const [char, k] of [['练', 1], ['练', 6], ['紫', 6], ['练', 7]]) {
    const {path: p, median, feature} = reviewed(char, k);
    const res = outlineMedianForStroke(p, feature, median);
    assert.equal(res.reason, null, `${char} ${k}: ${res.reason}`);
    assert.deepEqual(res.witness.bulges, [], `${char} 第 ${k} 笔 ${feature}`);
  }
});

test('在干净的横上贴一块三角就报：绿 第 5 笔下缘中段向下 22 单位、宽 80', () => {
  const clean = lv.glyph.strokes[4];
  assert.deepEqual(outlineMedianForStroke(clean, '横', lv.glyph.medians[4]).witness.bulges, []);
  const bumped = clean.replace('L 440.32 617.472 L 769.024 617.472', 'L 440.32 617.472 L 560 617.472 L 600 595 L 640 617.472 L 769.024 617.472');
  assert.notEqual(bumped, clean);
  const res = outlineMedianForStroke(bumped, '横', lv.glyph.medians[4]);
  assert.equal(res.reason, null);
  assert.equal(res.witness.bulges.length, 1, JSON.stringify(res.witness.bulges));
  assert.equal(res.witness.bulges[0].side, '下侧');
  assert.ok(res.witness.bulges[0].h >= 33);
});

test('算不出中线的笔没有剖面、没有见证', () => {
  const res = outlineMedianForStroke('M 100 100 L 104 100 L 102 103 Z', '点', [[100, 100], [104, 100]]);
  assert.notEqual(res.reason, null);
  assert.equal(res.profile, undefined);
  assert.equal(res.witness, undefined);
});

test('生成接入：outlineMedianPass 对 绿 夹具的区域写 stroke_witness——第 6 笔一条鼓包、其余空清单或记明，只存判定用的部分；开关关闭不产出', () => {
  // 外层若以 OUTLINE_MEDIANS=off 跑整套测试，这一段先把开关打开，末尾再验关闭
  const saved = process.env.OUTLINE_MEDIANS; delete process.env.OUTLINE_MEDIANS;
  try {
  const entry = catalog['绿'];
  const out = outlineMedianPass({glyph: lv.glyph, log: []}, entry, null);
  assert.equal(out.median_source, OUTLINE_MEDIAN_VERSION);
  const w = out.stroke_witness;
  assert.equal(w.length, 11);
  assert.equal(w[5].bulges.length, 1, JSON.stringify(w[5]));
  for (const k of [4, 10]) assert.deepEqual(w[k].bulges, []);
  assert.ok(w.every(x => x && (x.insufficient || (Array.isArray(x.bulges) && Array.isArray(x.short) && x.band === undefined))), JSON.stringify(w.map(x => x && Object.keys(x))));
  assert.ok(JSON.stringify(w).length < 1500, `stroke_witness ${JSON.stringify(w).length} 字节`);
  assert.ok(out.log.some(l => /第 6 笔区域鼓包/.test(l.message)), out.log.map(l => l.message).join('\n'));
  process.env.OUTLINE_MEDIANS = 'off';
  assert.equal(outlineMedianPass({glyph: lv.glyph, log: []}, entry, null).stroke_witness, undefined);
  } finally { saved === undefined ? delete process.env.OUTLINE_MEDIANS : process.env.OUTLINE_MEDIANS = saved; }
});

// 已验收产物里已查明的切口缺陷：报出来是对的，轮廓不改（已验收产物只动中线），留待人工复看。
//   冷 第 2 笔、渐 第 3 笔、漂 第 3 笔、藻 第 6 笔的提（全量刷新后出现）：根部左缘横伸一根约 75×35 的刺——区域里有、字体里没有墨，
//   叠字体核对过（~/Repositories/tmp/median-turn-exp/out/d20/hot.png）。
//   资 第 2 笔提曾归在这一类，是错的：那一块字体里有墨，是宋体提根部合法的顿笔长瓣，旧中线没进瓣才在一侧凸出来；
//   main 的 D17 把中线改进瓣后不再报，不列。
const KNOWN_CUT_DEFECTS = ['冷 第 2 笔', '渐 第 3 笔', '漂 第 3 笔', '藻 第 6 笔'];

test('横收笔的鳞不报：绽 第 9 笔横（鳞的峰在 68%、半宽 73 对笔身 15，末端前三十来个单位处斜着回到笔身宽）、暝 第 6 笔横钩的横腿接钩处', t => {
  const {path: strokePath, median, feature} = reviewed('绽', 9);
  const r = outlineMedianForStroke(strokePath, feature, median);
  assert.deepEqual(r.witness.bulges, [], JSON.stringify(r.witness.bulges));
  // 鳞里的截面宽到 80 以上、笔身只有 30 上下：按全体中位当基线（35）时衬线在末端前就「回落」，曾因此被报
  const leg = r.profile.legs[0], hs = leg.stations.map(s => Math.hypot(s.outer[0] - s.inner[0], s.outer[1] - s.inner[1]));
  assert.ok(Math.max(...hs) >= 80 && Math.min(...hs) <= 32, JSON.stringify(hs.map(Math.round)));
  const file = path.join(data, 'auto', '暝'.codePointAt(0).toString(16) + '.json');
  if (fs.existsSync(file)) {
    const c = JSON.parse(fs.readFileSync(file, 'utf8'));
    const seq = catalog[c.char].sequence.map(s => s[0]);
    const w = outlineMedianForStroke(c.glyph.strokes[5], seq[5], c.glyph.medians[5]).witness;
    assert.equal(seq[5], '横钩');
    assert.deepEqual(w.bulges, [], JSON.stringify(w.bulges));
  } else t.diagnostic('data/auto 里没有 暝 的候选，横钩一段跳过');
});

test('候选 reasons 里残留的 region_bulge 不再自带阻断：见证按当前轮廓重算', () => {
  const seq = catalog['绿'].sequence.map(s => s[0]);
  const clean = seq.map(() => ({bulges: [], short: []}));
  const base = {char: '绿', glyph: lv.glyph, sequence: seq, reasons: ['region_bulge'], log: [], geometry: {missing_px: 0, overflow_px: 0, empty_strokes: [], fragmented_strokes: [], strokes: seq.map(() => ({median_points_outside: 0}))}};
  assert.ok(!judgeAcceptance({...base, stroke_witness: clean}).blocking.includes('region_bulge'));
  const real = seq.map((_, k) => outlineMedianForStroke(lv.glyph.strokes[k], seq[k], lv.glyph.medians[k]).witness);
  assert.ok(judgeAcceptance({...base, reasons: [], stroke_witness: real}).blocking.includes('region_bulge'));
});

test('已验收字群（刷新过中线的字）单腿笔名零命中，已查明的切口缺陷除外', t => {
  const reviews = path.join(data, 'reviews');
  const refreshed = fs.existsSync(reviews) ? fs.readdirSync(reviews).filter(f => f.endsWith('.json') && fs.readFileSync(path.join(reviews, f), 'utf8').includes('"median_refresh"')).map(f => String.fromCodePoint(parseInt(f, 16))) : [];
  if (!refreshed.length) { t.diagnostic('data/reviews 里没有刷新过中线的记录，跳过'); return; }
  // 全量刷新后有三四千字，逐字跑一遍要十分钟：等距抽样约 300 字，已查明的切口缺陷所在的字必查
  const must = new Set(KNOWN_CUT_DEFECTS.map(d => d.split(' ')[0]));
  const step = Math.max(1, Math.round(refreshed.length / 300));
  const chars = refreshed.filter((c, i) => i % step === 0 || must.has(c));
  t.diagnostic(`刷新过中线的字 ${refreshed.length}，查 ${chars.length} 个（每 ${step} 个取 1）`);
  const hits = [];
  for (const char of chars) {
    const file = path.join(data, 'reviewed', `${char}.json`);
    if (!fs.existsSync(file)) continue;
    const g = JSON.parse(fs.readFileSync(file, 'utf8'));
    g.strokes.forEach((p, k) => {
      const feature = catalog[char]?.sequence?.[k]?.[0];
      if (!feature || !singleLeg(feature)) return;
      const res = outlineMedianForStroke(p, feature, g.medians[k]);
      if (res.witness?.bulges.length) hits.push(`${char} 第 ${k + 1} 笔 ${feature}`);
    });
  }
  assert.ok(refreshed.length >= 200, `刷新过的字 ${refreshed.length}`);
  assert.deepEqual(hits.filter(h => !KNOWN_CUT_DEFECTS.some(d => h.startsWith(d))), []);
  t.diagnostic(`单腿命中：${hits.join('；') || '无'}`);
});
