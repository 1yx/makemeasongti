// 中线画板（#/median-lab）：把一笔的轮廓放大到 2048×2048 的 SVG，预载按轮廓量（OpenSpec recompute-medians-from-outline）算出的中线，
// 用户在上面点出想要的中线，「保存」把字形坐标 JSON 写到 data/hand-medians/<字>.json（每字一份、按笔号，重复保存覆盖），用来逐类笔名收集人工标准。
// 取候选（或已验收产物）该笔的轮廓、笔名、产物中线，算新中线与参考层（外缘、平直段、骨架、测站）。本模块只写人工标准；
// 保存之后把这一笔写回候选与草稿（钉住）由 app/server/hand-median-writeback.mjs 做（design D26），/api/median-save 在路由里接上。
// 「看过，没问题」只留痕（OpenSpec folded-stroke-median-sampling）：同一份文件的 looked 清单记笔号、笔名、时间与当时预载中线的走势签名，不存点；
// 走势页拿这个签名和索引里现在的签名比，不同（规则改了、走势变了）就不算看过。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {outlineMedian, outlineMedianForStroke, OUTLINE_MEDIAN_VERSION, strokeOutlineInfo} from '../lib/bridges/outline-median.mjs';
import {trendFor} from '../lib/stroke-trends.mjs';

const codePattern = /^[0-9a-f]{1,6}$/;
const SCHEMA = 'hand-median-v1';
const POINT_LIMIT = 400, COORD_LIMIT = 1500;
const OUTER_RUN_LIMIT = 20, OUTER_POINT_LIMIT = 2000;

export function createMedianLab({catalog, candidates, dataDir = fileURLToPath(new URL('../../data/', import.meta.url))}) {
  const strokeCount = char => catalog.characters[char]?.count ?? catalog.characters[char]?.sequence?.length ?? 0;

  // 定位字与笔：预览（URLSearchParams）与保存（请求体）共用，返回 {char, stroke, feature}
  function locate({char, code, stroke}) {
    char = char || (codePattern.test(code ?? '') ? String.fromCodePoint(parseInt(code, 16)) : '');
    if ([...char].length !== 1 || !catalog.characters[char]) throw Error('未知字符');
    const count = strokeCount(char), k = Number(stroke);
    if (!Number.isInteger(k) || k < 1 || k > count) throw Error(`笔号须在 1–${count} 之间`);
    return {char, stroke: k, feature: catalog.characters[char].sequence[k - 1][0]};
  }
  const locateParams = params => locate(Object.fromEntries(params));

  // 人工标准：data/hand-medians/<字>.json —— {schema, char, strokes: [{stroke, feature, points, saved_at}], looked: [{stroke, feature, at, sig}], outer_edges: [{stroke, feature, runs, saved_at}]}，坐标同 medians（1024 栅格、y 向上）。
  // 只认 schema；strokes、looked、outer_edges 不是数组时当作空（looked、outer_edges 是后来加的，旧文件没有）。
  const savedFile = char => path.join(dataDir, 'hand-medians', `${char}.json`);
  const readHand = char => {
    const empty = {strokes: [], looked: [], outer_edges: []};
    try {
      const d = JSON.parse(fs.readFileSync(savedFile(char), 'utf8'));
      if (d?.schema !== SCHEMA) return empty;
      return {
        strokes: Array.isArray(d.strokes) ? d.strokes : [],
        looked: Array.isArray(d.looked) ? d.looked : [],
        outer_edges: Array.isArray(d.outer_edges) ? d.outer_edges : [],
      };
    } catch { return empty; }
  };
  const readSaved = char => readHand(char).strokes;
  const compactPoints = points => '[' + points.map(p => '[' + p.join(', ') + ']').join(', ') + ']';
  const compactRuns = runs => '[' + runs.map(compactPoints).join(', ') + ']';
  // 一笔一行，看 diff 方便；先写临时文件再改名。没有看过的笔或手画外缘时不写对应字段，老文件的格式不变。
  function writeSaved(char, strokes, looked = [], outerEdges = []) {
    const file = savedFile(char), tmp = `${file}.${process.pid}.tmp`;
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const q = JSON.stringify;
    const hasLooked = looked.length > 0, hasOuter = outerEdges.length > 0;
    const lines = ['{', `  "schema": ${q(SCHEMA)},`, `  "char": ${q(char)},`, '  "strokes": [',
      ...strokes.map((s, i) => `    {${q('stroke')}: ${s.stroke}, ${q('feature')}: ${q(s.feature)}, ${q('points')}: ${compactPoints(s.points)}, ${q('saved_at')}: ${q(s.saved_at)}}${i < strokes.length - 1 ? ',' : ''}`),
      `  ]${hasLooked || hasOuter ? ',' : ''}`];
    if (hasLooked) lines.push('  "looked": [',
      ...looked.map((l, i) => `    {${q('stroke')}: ${l.stroke}, ${q('feature')}: ${q(l.feature)}, ${q('at')}: ${q(l.at)}, ${q('sig')}: ${l.sig == null ? 'null' : q(l.sig)}}${i < looked.length - 1 ? ',' : ''}`),
      `  ]${hasOuter ? ',' : ''}`);
    if (hasOuter) lines.push('  "outer_edges": [',
      ...outerEdges.map((o, i) => `    {${q('stroke')}: ${o.stroke}, ${q('feature')}: ${q(o.feature)}, ${q('runs')}: ${compactRuns(o.runs)}, ${q('saved_at')}: ${q(o.saved_at)}}${i < outerEdges.length - 1 ? ',' : ''}`),
      '  ]');
    lines.push('}', '');
    fs.writeFileSync(tmp, lines.join('\n'));
    fs.renameSync(tmp, file);
    return path.relative(path.resolve(dataDir, '..'), file);
  }
  const validPoint = p => Array.isArray(p) && p.length === 2 && p.every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= COORD_LIMIT);
  function save({points, ...where}) {
    const {char, stroke, feature} = locate(where);
    if (!Array.isArray(points) || points.length < 2) throw Error('至少要两个点才能保存');
    if (points.length > POINT_LIMIT) throw Error(`点数超过 ${POINT_LIMIT}`);
    if (points.some(p => !validPoint(p))) throw Error('坐标须是 [[x,y],…] 的数字对');
    const hand = readHand(char), before = hand.strokes;
    const entry = {stroke, feature, points: points.map(p => p.map(v => Math.round(v * 10) / 10)), saved_at: new Date().toISOString()};
    const strokes = [...before.filter(s => s.stroke !== stroke), entry].sort((a, b) => a.stroke - b.stroke);
    // 保存优先：这一笔有了手画的标准，就不再留看过的记录；手画外缘独立保留
    const file = writeSaved(char, strokes, hand.looked.filter(l => l.stroke !== stroke), hand.outer_edges);
    return {ok: true, file, char, stroke, feature, points: entry.points, count: entry.points.length, replaced: before.some(s => s.stroke === stroke), total: strokes.length};
  }
  function remove(where) {
    const {char, stroke} = locate(where), hand = readHand(char), strokes = hand.strokes.filter(s => s.stroke !== stroke);
    if (strokes.length === hand.strokes.length) return {ok: true, char, stroke, removed: false, total: hand.strokes.length};
    if (strokes.length || hand.looked.length || hand.outer_edges.length) writeSaved(char, strokes, hand.looked, hand.outer_edges); else fs.rmSync(savedFile(char), {force: true});
    return {ok: true, char, stroke, removed: true, total: strokes.length};
  }

  // 手画外缘（与手画中线、看过记录互相独立，不写回候选或产物）：runs 是 1–20 段沿轮廓边吸附出的折线，每段 ≥ 2 点
  function saveOuter({runs, ...where}) {
    const {char, stroke, feature} = locate(where);
    if (!Array.isArray(runs) || !runs.length) throw Error('至少要画一段外缘才能保存');
    if (runs.length > OUTER_RUN_LIMIT) throw Error(`外缘段数超过 ${OUTER_RUN_LIMIT}`);
    let pointCount = 0;
    const cleanRuns = runs.map(run => {
      if (!Array.isArray(run) || run.length < 2) throw Error('每段外缘至少要两个点');
      if (run.some(p => !validPoint(p))) throw Error('外缘坐标须是 [[x,y],…] 的数字对');
      pointCount += run.length;
      return run.map(p => p.map(v => Math.round(v * 10) / 10));
    });
    if (pointCount > OUTER_POINT_LIMIT) throw Error(`外缘总点数超过 ${OUTER_POINT_LIMIT}`);
    const hand = readHand(char), before = hand.outer_edges;
    const entry = {stroke, feature, runs: cleanRuns, saved_at: new Date().toISOString()};
    const outerEdges = [...before.filter(o => o.stroke !== stroke), entry].sort((a, b) => a.stroke - b.stroke);
    const file = writeSaved(char, hand.strokes, hand.looked, outerEdges);
    return {ok: true, file, char, stroke, feature, runs: entry.runs, runCount: entry.runs.length, pointCount, replaced: before.some(o => o.stroke === stroke), total: outerEdges.length};
  }
  function removeOuter(where) {
    const {char, stroke} = locate(where), hand = readHand(char), outerEdges = hand.outer_edges.filter(o => o.stroke !== stroke);
    if (outerEdges.length === hand.outer_edges.length) return {ok: true, char, stroke, removed: false, total: hand.outer_edges.length};
    if (hand.strokes.length || hand.looked.length || outerEdges.length) writeSaved(char, hand.strokes, hand.looked, outerEdges); else fs.rmSync(savedFile(char), {force: true});
    return {ok: true, char, stroke, removed: true, total: outerEdges.length};
  }

  // 该笔的产物中线与按轮廓量（过门禁）的结果；预载的中线与它的走势签名由此而来
  function measure(char, stroke, feature) {
    const candidate = candidates.stored(char);
    const path = candidate?.glyph?.strokes?.[stroke - 1], product = candidate?.glyph?.medians?.[stroke - 1];
    if (!path) throw Error(`「${char}」还没有候选，先在审查页生成`);
    const measured = outlineMedian(path, feature);
    const gated = outlineMedianForStroke(path, feature, product ?? measured.points ?? [[0, 0], [0, 0]]);
    const prefill = gated.line ?? product ?? null;
    return {path, candidate, measured, gated, prefill};
  }

  // 看过，没问题：不动点，记这一笔与当时预载中线的走势签名（按当前规则现算，与走势索引用同一个签名函数；算不出的记 null）
  function look(where) {
    const {char, stroke, feature} = locate(where);
    const hand = readHand(char);
    if (hand.strokes.some(s => s.stroke === stroke)) throw Error('这一笔已保存手画中线，以保存为准，不记看过');
    const {gated} = measure(char, stroke, feature);
    const sig = gated.line ? trendFor(gated, feature).sig : null;
    const entry = {stroke, feature, at: new Date().toISOString(), sig};
    const looked = [...hand.looked.filter(l => l.stroke !== stroke), entry].sort((a, b) => a.stroke - b.stroke);
    return {ok: true, file: writeSaved(char, hand.strokes, looked, hand.outer_edges), char, stroke, sig, total: looked.length};
  }
  function unlook(where) {
    const {char, stroke} = locate(where), hand = readHand(char), looked = hand.looked.filter(l => l.stroke !== stroke);
    if (looked.length === hand.looked.length) return {ok: true, char, stroke, removed: false, total: hand.looked.length};
    if (looked.length || hand.strokes.length || hand.outer_edges.length) writeSaved(char, hand.strokes, looked, hand.outer_edges); else fs.rmSync(savedFile(char), {force: true});
    return {ok: true, char, stroke, removed: true, total: looked.length};
  }

  // params: URLSearchParams（char 或 code、stroke）
  function preview(params) {
    const {char, stroke, feature} = locateParams(params);
    const {path, candidate, measured, gated, prefill} = measure(char, stroke, feature);
    const product = candidate?.glyph?.medians?.[stroke - 1];
    const skeleton = measured.skeleton ? Array.from(measured.skeleton.data).flatMap((v, i) => v ? [[+(measured.skeleton.x0 + ((i % measured.skeleton.w) + 0.5) / measured.skeleton.scale).toFixed(1), +(measured.skeleton.y0 + (Math.floor(i / measured.skeleton.w) + 0.5) / measured.skeleton.scale).toFixed(1)]] : []) : [];
    const info = strokeOutlineInfo(path, prefill ?? product ?? [[0, 0], [1, 1]]);
    const hand = readHand(char), kept = hand.strokes.find(s => s.stroke === stroke), seen = hand.looked.find(l => l.stroke === stroke), keptOuter = hand.outer_edges.find(o => o.stroke === stroke);
    return {
      char, stroke, feature, count: strokeCount(char), sequence: catalog.characters[char].sequence.map(s => s[0]),
      version: OUTLINE_MEDIAN_VERSION, gated: gated.reason ?? null,
      rings: info.rings, straight: info.straight, outer: info.outer, viewBox: info.viewBox,
      old: (product ?? []).map(p => p.map(v => Math.round(v * 10) / 10)),
      prefill: (prefill ?? []).map(p => p.map(v => Math.round(v * 10) / 10)),
      notes: measured.notes, legs: measured.legs, skeleton,
      median_source: candidate?.median_source ?? null, replaced: candidate?.median_replaced?.includes(stroke) ?? false,
      saved: kept ? {points: kept.points, saved_at: kept.saved_at} : null, savedStrokes: hand.strokes.map(s => s.stroke),
      looked: seen ? {at: seen.at, sig: seen.sig} : null, lookedStrokes: hand.looked.map(l => l.stroke),
      savedOuter: keptOuter ? {runs: keptOuter.runs, saved_at: keptOuter.saved_at} : null, outerStrokes: hand.outer_edges.map(o => o.stroke),
    };
  }

  return {preview, save, remove, look, unlook, saveOuter, removeOuter};
}
