// 人工审查记录的构造（/api/review 写入路径）：人工字段按请求生成；product_sha256 记下人此刻看到的产物（glyph＋bridges＋order＋reversed），
// 校准时据此判断这条判断说的还是不是眼前这张图（app/lib/ai-prescreen.mjs judgmentBinding）。
// AI 预审记录只在它绑定的候选（revision，或产物指纹）仍有效时随写保留。
import {aiPrescreenVerdict, productSha256} from '../lib/ai-prescreen.mjs';

export function buildReviewRecord({char, candidate, body, existingReview, glyphSha256, now = new Date().toISOString()}) {
  return {char, glyph_sha256: glyphSha256, product_sha256: productSha256(candidate), confirmed_warnings: body.decision === 'reviewed_pass' ? candidate.reasons : [], revision: candidate.revision,
    decision: body.decision, reason: String(body.reason || '').slice(0, 2000), confirmed: body.confirmed === true, updated_at: now,
    ...(aiPrescreenVerdict(candidate, existingReview) ? {ai_prescreen: existingReview.ai_prescreen} : {})};
}
