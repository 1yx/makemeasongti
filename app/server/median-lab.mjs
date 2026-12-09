// 中线画板（#/median-lab）：把一笔的轮廓放大到 2048×2048 的 SVG，预载按轮廓量（OpenSpec recompute-medians-from-outline）算出的中线，
// 用户在上面点出想要的中线、导出字形坐标 JSON，用来逐类笔名收集人工标准。这里只读：取候选（或已验收产物）该笔的轮廓、笔名、产物中线，
// 算新中线与参考层（外缘、平直段、骨架、测站），不写候选、草稿或验收记录。
import {outlineMedian, outlineMedianForStroke, OUTLINE_MEDIAN_VERSION, strokeOutlineInfo} from '../lib/bridges/outline-median.mjs';

const codePattern = /^[0-9a-f]{1,6}$/;

export function createMedianLab({catalog, candidates}) {
  const strokeCount = char => catalog.characters[char]?.count ?? catalog.characters[char]?.sequence?.length ?? 0;

  // params: URLSearchParams（char 或 code、stroke）
  function preview(params) {
    const code = params.get('code'), char = params.get('char') || (codePattern.test(code ?? '') ? String.fromCodePoint(parseInt(code, 16)) : '');
    if ([...char].length !== 1 || !catalog.characters[char]) throw Error('未知字符');
    const count = strokeCount(char), stroke = Number(params.get('stroke'));
    if (!Number.isInteger(stroke) || stroke < 1 || stroke > count) throw Error(`笔号须在 1–${count} 之间`);
    const candidate = candidates.stored(char);
    const path = candidate?.glyph?.strokes?.[stroke - 1], product = candidate?.glyph?.medians?.[stroke - 1];
    if (!path) throw Error(`「${char}」还没有候选，先在审查页生成`);
    const [feature] = catalog.characters[char].sequence[stroke - 1];
    const on = process.env.OUTLINE_MEDIANS !== 'off';
    const measured = outlineMedian(path, feature);
    const gated = on ? outlineMedianForStroke(path, feature, product ?? measured.points ?? [[0, 0], [0, 0]]) : {line: null, reason: '开关关闭'};
    const prefill = on ? (gated.line ?? product ?? null) : (product ?? null);
    const skeleton = measured.skeleton ? Array.from(measured.skeleton.data).flatMap((v, i) => v ? [[+(measured.skeleton.x0 + ((i % measured.skeleton.w) + 0.5) / measured.skeleton.scale).toFixed(1), +(measured.skeleton.y0 + (Math.floor(i / measured.skeleton.w) + 0.5) / measured.skeleton.scale).toFixed(1)]] : []) : [];
    const info = strokeOutlineInfo(path, prefill ?? product ?? [[0, 0], [1, 1]]);
    return {
      char, stroke, feature, count, sequence: catalog.characters[char].sequence.map(s => s[0]),
      version: on ? OUTLINE_MEDIAN_VERSION : null, gated: gated.reason ?? null,
      rings: info.rings, straight: info.straight, outer: info.outer, viewBox: info.viewBox,
      old: (product ?? []).map(p => p.map(v => Math.round(v * 10) / 10)),
      prefill: (prefill ?? []).map(p => p.map(v => Math.round(v * 10) / 10)),
      notes: measured.notes, legs: measured.legs, skeleton,
      median_source: candidate?.median_source ?? null, replaced: candidate?.median_replaced?.includes(stroke) ?? false,
    };
  }

  return {preview};
}
