// Run with Playwright browser_run_code_unsafe against the repository's static server on 4401. Read-only.
async (page) => {
 const tab=await page.context().newPage();
 try{
  await tab.goto('http://localhost:4401/');
  return await tab.evaluate(async()=>{
   const {measure,rasterize}=await import('/scripts/technical-validation/geometry.js'),{canApprove}=await import('/app/lib/review-policy.mjs');
   const data=await(await fetch('/scripts/archive/whole-bi-validation/candidates.json')).json(),rows=[];if(!data.complete||!data.production_records_unchanged)throw Error('Generation is incomplete or production records changed');
   for(const sample of data.cases){
    const c=sample.candidate,m=measure(c.glyph.strokes,rasterize([c.path],1024),c.glyph.medians.map(x=>x||[]),1024),reasons=[...c.reasons];
    if(m.missing_px>3||m.overflow_px>3)reasons.push('composite_difference');if(m.empty_strokes.length)reasons.push('empty_strokes');if(m.fragmented_strokes.length)reasons.push('fragmented_strokes');if(m.strokes.some(s=>s.median_points_outside))reasons.push('median_points_outside');
    if(c.raw.length===sample.expected_count&&sample.component.contained&&(!sample.component.order_matches||!sample.component.directions_match))reasons.push('component_order_or_direction_mismatch');
    if(c.raw.length===sample.expected_count&&!sample.component.contained)reasons.push('component_revalidation_required');
    const status=reasons.length?'needs_review':'machine_pass',eligible=canApprove({...c,status,reasons,geometry:m});
    rows.push({char:sample.char,expected_count:sample.expected_count,actual_count:c.raw.length,font_file:c.font_file,font_sha256:c.font_sha256,method:c.method,component:sample.component,reasons:[...new Set(reasons)],geometry:m,classification:sample.char==='珌'?'accepted_control':eligible?'ready_for_human_review':'needs_repair',human_review:sample.char==='珌'?'previously_reviewed_pass':'pending',candidate_revision_source:c.hash});
   }
   if(rows.length!==31||new Set(rows.map(r=>r.char)).size!==31)throw Error('Expected exactly 31 distinct targets');
   if(rows.some(r=>r.classification==='ready_for_human_review'&&(!r.component.contained||!r.component.order_matches||!r.component.directions_match)))throw Error('Reviewable target must retain verified template correspondence');
   for(const [char,flag] of [['䎵','large_anchor_displacement'],['䛑','component_contour_not_isolated'],['𩨲','component_contour_not_isolated']]){const row=rows.find(r=>r.char===char);if(!row?.reasons.includes(flag)||row.classification!=='needs_repair')throw Error('Exception routing regression: '+char);}
   return {size:1024,template_sha256:data.template_sha256,algorithm_sha256:data.algorithm_sha256,summary:{total:31,component_contained:rows.filter(r=>r.component.contained).length,whole_count_correct:rows.filter(r=>r.actual_count===r.expected_count).length,accepted_control:1,ready_for_human_review:rows.filter(r=>r.classification==='ready_for_human_review').length,needs_repair:rows.filter(r=>r.classification==='needs_repair').length},rows};
  });
 }finally{await tab.close();}
}
