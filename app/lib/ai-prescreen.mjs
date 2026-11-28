// AI 预审记录的有效性（glyph-ai-prescreen）。一条判断绑的是判字时看到的那张图——产物＝glyph（轮廓与中线）＋bridges（切法）＋order（笔序）＋reversed（方向）。
// 候选重建后 revision 必变（算法哈希、字表版本、模板都进了 revision），图却常常没变：revision 相同、或产物指纹相同，都算有效；图变了才过期。
// 本模块不在算法哈希清单里（app/server/context.mjs）：预审的记账方式变了，不该让全部候选过期。永不参与 accepted()／canApprove 的判定。
import crypto from 'node:crypto';

const sha256 = text => crypto.createHash('sha256').update(text).digest('hex');
export const glyphSha256 = candidate => sha256(JSON.stringify(candidate.glyph));
export const productSha256 = candidate => sha256(JSON.stringify({glyph: candidate.glyph, bridges: candidate.bridges, order: candidate.order, reversed: candidate.reversed}));

// 记录与当前候选的关系：'revision'＝同一份候选；'product'＝候选重建过、图未变；null＝没有记录，或图已变。
export function prescreenBinding(candidate, review) {
  const p = review?.ai_prescreen;
  if (!p || !candidate?.glyph || typeof p.verdict !== 'string') return null;
  if (p.revision === candidate.revision && p.glyph_sha256 === glyphSha256(candidate)) return 'revision';
  if (typeof p.product_sha256 === 'string' && p.product_sha256 === productSha256(candidate)) return 'product';
  return null;
}

export function aiPrescreenVerdict(candidate, review) {
  return prescreenBinding(candidate, review) ? review.ai_prescreen.verdict : null;
}

// 人工判断与当前候选的关系（校准用）：'revision'／'product' 同上；
// 'glyph'＝旧记录没有产物指纹、只有中线指纹且中线未变——切法是否变过无从得知，只能单列给人确认；null＝图已变或没有记录。
export function judgmentBinding(candidate, review) {
  if (!candidate?.glyph || !review?.decision) return null;
  if (review.revision === candidate.revision) return 'revision';
  if (typeof review.product_sha256 === 'string') return review.product_sha256 === productSha256(candidate) ? 'product' : null;
  if (typeof review.glyph_sha256 === 'string') return review.glyph_sha256 === glyphSha256(candidate) ? 'glyph' : null;
  return null;
}

// 人对一张图给过的判断：'y'＝人按了验收（reviewed_pass，页面要求确认后才写这个值；或对自动落盘的候选按了确认——automatic_pass 且 confirmed 为真）；
// 'n'＝人写的退回（needs_review，且不是机器复判）。未经确认的自动落盘、skipped、pending、机器复判（带 rejudged 或 reason 以「历史复判」起头）都不是人的判断，返回 null。
export function humanJudgment(review) {
  if (!review?.decision) return null;
  if (review.decision === 'reviewed_pass') return 'y';
  if (review.decision === 'automatic_pass') return review.confirmed === true ? 'y' : null;
  if (review.decision !== 'needs_review') return null;
  return review.rejudged || /^历史复判/.test(review.reason || '') ? null : 'n';
}
