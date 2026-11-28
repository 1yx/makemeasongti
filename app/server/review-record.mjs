// 人工审查记录的构造（/api/review 写入路径）：人工字段按请求生成，AI 预审记录只在它绑定的 revision 仍有效时随写保留。
import {aiPrescreenVerdict} from '../lib/review-policy.mjs';

export function buildReviewRecord({char, candidate, body, existingReview, glyphSha256, now = new Date().toISOString()}) {
  return {char, glyph_sha256: glyphSha256, confirmed_warnings: body.decision === 'reviewed_pass' ? candidate.reasons : [], revision: candidate.revision,
    decision: body.decision, reason: String(body.reason || '').slice(0, 2000), confirmed: body.confirmed === true, updated_at: now,
    ...(aiPrescreenVerdict(candidate, existingReview) ? {ai_prescreen: existingReview.ai_prescreen} : {})};
}
