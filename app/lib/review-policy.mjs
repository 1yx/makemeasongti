// Correspondence uncertainty can be resolved by human playback review; structural and geometry failures cannot.
export function canApprove(candidate){
 return !!candidate?.geometry && candidate.measurement_source !== 'node' && candidate.geometry.measurement_source !== 'node' &&['machine_pass','needs_review'].includes(candidate.status)
  &&candidate.reasons.every(reason=>['uncertain_stroke_correspondence','stroke_playback_review'].includes(reason))
  &&candidate.glyph.strokes.length===candidate.expected_count&&candidate.glyph.medians.length===candidate.expected_count&&candidate.glyph.medians.every(m=>m?.length>=2)
  &&candidate.geometry.missing_px<=3&&candidate.geometry.overflow_px<=3
  &&candidate.geometry.empty_strokes.length===0&&candidate.geometry.fragmented_strokes.length===0
  &&candidate.geometry.strokes.every(s=>s.median_points_outside===0);
}
