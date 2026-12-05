// 自动验收判定＋已登记逐笔先验。先按共享判定（judgeAcceptance，在算法哈希清单里）出结论，再套先验结论；
// 本模块与 stroke-prior.mjs 都不在算法哈希清单里（app/server/context.mjs），启用或调整先验不让候选过期。
// 模式（STROKE_PRIOR）：off＝不算先验；report＝算并把结论附在判定上，不改结论；enforce＝先验通过且没有别的可疑时改判 machine_pass，先验不符时进复核。
import {judgeAcceptance} from './bridges/acceptance-judgment.mjs';
import {verifyStrokePrior, priorMode} from './stroke-prior.mjs';

export function judgeWithPrior(input, {prior: priorInput = null, mode = priorMode()} = {}) {
  const judgment = judgeAcceptance(input);
  if (mode === 'off' || !priorInput?.priors) return {...judgment, prior: null};
  return applyStrokePrior(judgment, verifyStrokePrior(priorInput), mode);
}

// 一笔的先验说明（判定里的逐笔检查条目、审查页、读字脚本共用）。
export function strokePriorDetail(stroke) {
  const pct = v => Math.round(v * 100) + '%';
  const bits = [];
  if (stroke.missing) bits.push(`缺段 ${pct(stroke.missing.from)}–${pct(stroke.missing.to)}${stroke.missing.to_stroke ? `，落在第 ${stroke.missing.to_stroke} 笔` : ''}`);
  if (stroke.foreign) bits.push(`多出 ${pct(stroke.foreign.ratio)} 落在第 ${stroke.foreign.stroke} 笔`);
  if (stroke.median?.issue) bits.push(stroke.median.issue);
  return bits.join('；') || (stroke.verdict === 'ok' ? '与已验收的同部件实例一致' : '与已验收的同部件实例对不上');
}

// 把先验结论套到共享判定上。blocking 非空时原样（结构错误已阻断，先验不再改结论）。
// 先验通过：每一笔的墨迹归属与中线（位置、方向）都对上了已验收的同部件实例——对应不确定、按参考中线比出来的可疑笔、加粗中线超限
//   都不再要求人工；按笔名的几何规则命中、接缝检查与缺证据仍照旧。两项软原因留在 soft／reasons 里作出处，只改结论与状态。
// 先验不符：高置信不符与可疑进逐笔检查与可疑笔，附笔号、缺段与去向，保持复核。
export function applyStrokePrior(judgment, prior, mode) {
  if (!prior) return {...judgment, prior: null};
  const out = {...judgment, prior};
  if (mode !== 'enforce' || judgment.blocking.length) return out;
  if (prior.verdict === 'fail') {
    const checks = prior.strokes.filter(stroke => stroke.verdict === 'wrong' || stroke.verdict === 'suspect')
      .map(stroke => ({stroke: stroke.stroke, rule: stroke.verdict === 'wrong' ? '先验不符' : '先验可疑', detail: strokePriorDetail(stroke)}));
    const suspect = [...new Set([...judgment.suspect_strokes, ...checks.map(check => check.stroke)])].sort((a, b) => a - b);
    const soft = judgment.soft.includes('stroke_playback_review') ? judgment.soft : [...judgment.soft, 'stroke_playback_review'];
    return {...out, stroke_checks: [...judgment.stroke_checks, ...checks], suspect_strokes: suspect, soft, reasons: [...judgment.blocking, ...soft], requires_review: true, verdict: 'needs_review'};
  }
  if (prior.verdict === 'pass') {
    const ruleStrokes = new Set(judgment.stroke_checks.map(check => check.stroke));
    const suspects = judgment.suspect_strokes.filter(stroke => ruleStrokes.has(stroke));
    const missing = judgment.missing_evidence.filter(item => item !== 'reference_or_guide');
    const requiresReview = suspects.length > 0 || missing.length > 0;
    const soft = requiresReview ? (judgment.soft.includes('stroke_playback_review') ? judgment.soft : [...judgment.soft, 'stroke_playback_review'])
      : judgment.soft.filter(reason => reason !== 'stroke_playback_review');
    return {...out, suspect_strokes: suspects, missing_evidence: [...missing, ...(judgment.missing_evidence.includes('reference_or_guide') ? ['reference_or_guide'] : [])],
      soft, reasons: [...judgment.blocking, ...soft],
      requires_review: requiresReview, verdict: requiresReview ? 'needs_review' : 'machine_pass', prior_satisfied: true};
  }
  return out;
}
