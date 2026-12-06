// 生成侧守卫②（OpenSpec keep-native-cuts-and-stroke-direction）：对应完成后，方向语义明确的笔名（点、撇、捺、横、竖、提及其起笔的折笔）
// 与有向中线主方向相反时（stroke-shape.mjs 的 directionContradictions：正向与规范方向点积 ≤−0.7、倒过来 ≥0.7，折笔须有明显转折），
// 翻转该笔方向（中线倒序、区域方向标记取反）。只在以下三条都满足时采用，并记 direction_repair：
//   ① 矛盾消失：该笔不再命中，也没有别的笔新命中；
//   ② 相邻笔衔接不变差：有先验索引时，前后两笔的先验结论不从通过变不符／可疑、全字不符笔数不增加（先验按同部件已验收实例核对位置与方向）；
//   ③ 逐笔违例不增加：名形旗标数不增加。
// D6 门槛：积压命中 480（≥30），已验收命中 3 且核对都是真缺陷（神 虎 蠲），所以默认打开；DIRECTION_REPAIR=off 关闭。
import {directionContradictions} from './stroke-shape.mjs';
import {shapeViolations} from './native-cut-repair.mjs';
import {loadStrokePriors, verifyStrokePrior, DEFAULT_ROOT} from '../stroke-prior.mjs';
import path from 'node:path';

export const DIRECTION_REPAIR_VERSION = 'direction-2026-12-06.1';
export const directionRepairEnabled = () => process.env.DIRECTION_REPAIR !== 'off';

// 先验索引按服务同一约定取 DATA_DIR（缺省仓库 data/）；缺失返回 null。
function priors() {
  try { return loadStrokePriors(process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(DEFAULT_ROOT, 'data'), {root: DEFAULT_ROOT, rebuild: false}); } catch { return null; }
}
const verdictOf = (result, stroke) => result?.strokes.find(s => s.stroke === stroke)?.verdict ?? 'insufficient';
const RANK = {ok: 0, insufficient: 0, suspect: 1, wrong: 2};

// 守卫主体：逐笔试翻转，三条都满足才采用；返回采用后的结果（带 direction_repair）或原结果。
export function directionRepair({input, entry, out, models}) {
  const hits = directionContradictions(entry.sequence, out.glyph?.medians);
  if (!hits.length || out.glyph.medians.length !== entry.count) return out;
  const debug = !!process.env.XG_DEBUG;
  const index = priors();
  const priorOf = glyph => {
    if (!index) return null;
    try { return verifyStrokePrior({char: input.char, glyph, sequence: entry.sequence, catalog: {models}, outline: input.path, priors: index, guide: out.guide}); } catch { return null; }
  };
  const medians = out.glyph.medians.map(m => [...m]);
  const reversed = [...out.reversed];
  const baseShape = shapeViolations(entry.sequence, out.glyph);
  let basePrior = null;
  const flipped = [];
  for (const {stroke} of hits) {
    const k = stroke - 1, region = out.order[k];
    medians[k] = [...medians[k]].reverse();
    const trialGlyph = {...out.glyph, medians};
    const remaining = directionContradictions(entry.sequence, trialGlyph);
    const resolved = !remaining.some(h => h.stroke === stroke) && remaining.length <= hits.length - flipped.length - 1;
    const shape = shapeViolations(entry.sequence, trialGlyph);
    let priorOk = true, trialPrior = null;
    if (index) {
      if (!basePrior) basePrior = priorOf(out.glyph);
      trialPrior = priorOf(trialGlyph);
      const wrong = r => r?.strokes.filter(s => s.verdict === 'wrong').length ?? 0;
      const neighbours = [stroke - 1, stroke + 1].filter(n => n >= 1 && n <= entry.count);
      priorOk = !!trialPrior && !!basePrior && wrong(trialPrior) <= wrong(basePrior) && neighbours.every(n => RANK[verdictOf(trialPrior, n)] <= RANK[verdictOf(basePrior, n)]);
    }
    const adopt = resolved && shape <= baseShape && priorOk;
    if (debug) console.error(`[direction] 第 ${stroke} 笔 ${entry.sequence[k][0]} 翻转：矛盾消失 ${resolved}（余 ${remaining.length}）名形 ${baseShape}→${shape} 先验 ${index ? (basePrior ? '不符 ' + basePrior.strokes.filter(s => s.verdict === 'wrong').length + '→' + (trialPrior?.strokes.filter(s => s.verdict === 'wrong').length ?? '-') + '，邻笔不变差 ' + priorOk : '未算') : '无索引'} → ${adopt ? '采用' : '不采用'}`);
    if (!adopt) { medians[k] = [...medians[k]].reverse(); continue; }
    reversed[region] = !reversed[region];
    flipped.push(stroke);
  }
  if (!flipped.length) return out;
  return {...out, reversed, glyph: {...out.glyph, medians}, direction_repair: {version: DIRECTION_REPAIR_VERSION, strokes: flipped}};
}
