// Correspondence uncertainty can be resolved by human playback review; structural and geometry failures cannot.
export function canApprove(candidate){
 return !!candidate?.geometry&&['machine_pass','needs_review'].includes(candidate.status)
  &&candidate.reasons.every(reason=>['uncertain_stroke_correspondence','stroke_playback_review'].includes(reason))
  &&candidate.glyph.strokes.length===candidate.expected_count&&candidate.glyph.medians.length===candidate.expected_count&&candidate.glyph.medians.every(m=>m?.length>=2)
  &&candidate.geometry.missing_px<=3&&candidate.geometry.overflow_px<=3
  &&candidate.geometry.empty_strokes.length===0&&candidate.geometry.fragmented_strokes.length===0
  &&candidate.geometry.strokes.every(s=>s.median_points_outside===0);
}

// AI 预审（glyph-ai-prescreen）：只读 reviews 文件的 ai_prescreen 字段，且只在它绑定的 revision 与产物哈希都和当前候选一致时才算有效；
// 候选重建后自动过期。永不参与 accepted()／canApprove 的判定。
import crypto from 'node:crypto';
export function aiPrescreenVerdict(candidate, review){
 const p=review?.ai_prescreen;
 if(!p||!candidate?.glyph||typeof p.verdict!=='string')return null;
 if(p.revision!==candidate.revision||p.glyph_sha256!==crypto.createHash('sha256').update(JSON.stringify(candidate.glyph)).digest('hex'))return null;
 return p.verdict;
}
