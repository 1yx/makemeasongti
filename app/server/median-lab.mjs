// 中线画板（#/median-lab）：把一笔的轮廓放大到 2048×2048 的 SVG，预载按轮廓量（OpenSpec recompute-medians-from-outline）算出的中线，
// 用户在上面点出想要的中线，「保存」把字形坐标 JSON 写到 data/hand-medians/<字>.json（每字一份、按笔号，重复保存覆盖），用来逐类笔名收集人工标准。
// 取候选（或已验收产物）该笔的轮廓、笔名、产物中线，算新中线与参考层（外缘、平直段、骨架、测站）；只写人工标准，不写候选、草稿或验收记录。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {outlineMedian, outlineMedianForStroke, OUTLINE_MEDIAN_VERSION, strokeOutlineInfo} from '../lib/bridges/outline-median.mjs';

const codePattern = /^[0-9a-f]{1,6}$/;
const SCHEMA = 'hand-median-v1';
const POINT_LIMIT = 400, COORD_LIMIT = 1500;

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

  // 人工标准：data/hand-medians/<字>.json —— {schema, char, strokes: [{stroke, feature, points, saved_at}]}，坐标同 medians（1024 栅格、y 向上）。
  const savedFile = char => path.join(dataDir, 'hand-medians', `${char}.json`);
  const readSaved = char => {
    try {
      const d = JSON.parse(fs.readFileSync(savedFile(char), 'utf8'));
      return d?.schema === SCHEMA && Array.isArray(d.strokes) ? d.strokes : [];
    } catch { return []; }
  };
  // 一笔一行、一点一行，看 diff 方便；先写临时文件再改名
  function writeSaved(char, strokes) {
    const file = savedFile(char), tmp = `${file}.${process.pid}.tmp`;
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const q = JSON.stringify;
    fs.writeFileSync(tmp, ['{', `  "schema": ${q(SCHEMA)},`, `  "char": ${q(char)},`, '  "strokes": [',
      ...strokes.map((s, i) => `    {${q('stroke')}: ${s.stroke}, ${q('feature')}: ${q(s.feature)}, ${q('points')}: ${compactPoints(s.points)}, ${q('saved_at')}: ${q(s.saved_at)}}${i < strokes.length - 1 ? ',' : ''}`),
      '  ]', '}', ''].join('\n'));
    fs.renameSync(tmp, file);
    return path.relative(path.resolve(dataDir, '..'), file);
  }
  const compactPoints = points => '[' + points.map(p => '[' + p.join(', ') + ']').join(', ') + ']';
  function save({points, ...where}) {
    const {char, stroke, feature} = locate(where);
    if (!Array.isArray(points) || points.length < 2) throw Error('至少要两个点才能保存');
    if (points.length > POINT_LIMIT) throw Error(`点数超过 ${POINT_LIMIT}`);
    if (points.some(p => !Array.isArray(p) || p.length !== 2 || p.some(v => typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > COORD_LIMIT))) throw Error('坐标须是 [[x,y],…] 的数字对');
    const before = readSaved(char);
    const entry = {stroke, feature, points: points.map(p => p.map(v => Math.round(v * 10) / 10)), saved_at: new Date().toISOString()};
    const strokes = [...before.filter(s => s.stroke !== stroke), entry].sort((a, b) => a.stroke - b.stroke);
    return {ok: true, file: writeSaved(char, strokes), char, stroke, count: entry.points.length, replaced: before.some(s => s.stroke === stroke), total: strokes.length};
  }
  function remove(where) {
    const {char, stroke} = locate(where), before = readSaved(char), strokes = before.filter(s => s.stroke !== stroke);
    if (strokes.length === before.length) return {ok: true, char, stroke, removed: false, total: before.length};
    if (strokes.length) writeSaved(char, strokes); else fs.rmSync(savedFile(char), {force: true});
    return {ok: true, char, stroke, removed: true, total: strokes.length};
  }

  // params: URLSearchParams（char 或 code、stroke）
  function preview(params) {
    const {char, stroke, feature} = locateParams(params);
    const candidate = candidates.stored(char);
    const path = candidate?.glyph?.strokes?.[stroke - 1], product = candidate?.glyph?.medians?.[stroke - 1];
    if (!path) throw Error(`「${char}」还没有候选，先在审查页生成`);
    const on = process.env.OUTLINE_MEDIANS !== 'off';
    const measured = outlineMedian(path, feature);
    const gated = on ? outlineMedianForStroke(path, feature, product ?? measured.points ?? [[0, 0], [0, 0]]) : {line: null, reason: '开关关闭'};
    const prefill = on ? (gated.line ?? product ?? null) : (product ?? null);
    const skeleton = measured.skeleton ? Array.from(measured.skeleton.data).flatMap((v, i) => v ? [[+(measured.skeleton.x0 + ((i % measured.skeleton.w) + 0.5) / measured.skeleton.scale).toFixed(1), +(measured.skeleton.y0 + (Math.floor(i / measured.skeleton.w) + 0.5) / measured.skeleton.scale).toFixed(1)]] : []) : [];
    const info = strokeOutlineInfo(path, prefill ?? product ?? [[0, 0], [1, 1]]);
    const saved = readSaved(char), kept = saved.find(s => s.stroke === stroke);
    return {
      char, stroke, feature, count: strokeCount(char), sequence: catalog.characters[char].sequence.map(s => s[0]),
      version: on ? OUTLINE_MEDIAN_VERSION : null, gated: gated.reason ?? null,
      rings: info.rings, straight: info.straight, outer: info.outer, viewBox: info.viewBox,
      old: (product ?? []).map(p => p.map(v => Math.round(v * 10) / 10)),
      prefill: (prefill ?? []).map(p => p.map(v => Math.round(v * 10) / 10)),
      notes: measured.notes, legs: measured.legs, skeleton,
      median_source: candidate?.median_source ?? null, replaced: candidate?.median_replaced?.includes(stroke) ?? false,
      saved: kept ? {points: kept.points, saved_at: kept.saved_at} : null, savedStrokes: saved.map(s => s.stroke),
    };
  }

  return {preview, save, remove};
}
