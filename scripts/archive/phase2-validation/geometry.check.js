// Run with Playwright browser_run_code_unsafe. Static server: python3 -m http.server 4401 --bind 127.0.0.1
async (page) => {
 const tab=await page.context().newPage();
 try{
  await tab.goto('http://localhost:4401/');
  return await tab.evaluate(async()=>{
   const {measure,rasterize}=await import('/scripts/technical-validation/geometry.js');
   const load=async stage=>{const r=await fetch('/scripts/archive/phase2-validation/'+(stage==='before'?'baseline.json':'candidates-after.json'));if(!r.ok)throw Error(await r.text());return r.json();};
   const before=await load('before'),after=await load('after'),safe=m=>m.missing_px<=2&&m.overflow_px<=2&&!m.empty_strokes.length&&!m.fragmented_strokes.length&&m.strokes.every(s=>!s.median_points_outside);
   const rows=after.cases.map(c=>{
    const old=before.cases.find(x=>x.char===c.char),original=rasterize([c.path],1024);
    const metrics=measure(c.glyph.strokes,original,c.glyph.medians.map(m=>m||[]),1024),native=measure(c.order.map(i=>c.raw[i]),original,c.glyph.medians.map(m=>m||[]),1024);
    const repaired=c.raw.length===c.expected_count&&safe(native)&&native.missing_px<=metrics.missing_px&&native.overflow_px<=metrics.overflow_px&&native.missing_px+native.overflow_px<metrics.missing_px+metrics.overflow_px;
    return {char:c.char,expected:c.expected_count,before:{count:old.raw.length,reasons:old.reasons,metrics:measure(old.glyph.strokes,original,old.glyph.medians.map(m=>m||[]),1024)},after:{count:c.raw.length,reasons:c.reasons,metrics,native_cut_repair:repaired,native_metrics:native},attempts:c.reference?.attempts,manual_review:c.reasons.length>0};
   });
   const correspondence=(after.correspondence||[]).map(({char,before:a,after:b})=>{
    const original=rasterize([b.path],1024),metrics=measure(b.glyph.strokes,original,b.glyph.medians,1024),native=measure(b.order.map(i=>b.raw[i]),original,b.glyph.medians,1024);
    return {char,before_scores:a.scores,after_scores:b.scores,before_reasons:a.reasons,after_reasons:b.reasons,method:b.method,cut_style:b.cut_style,metrics,native_metrics:native,automatic_native_repair:safe(native)&&!safe(metrics)&&native.missing_px<=metrics.missing_px&&native.overflow_px<=metrics.overflow_px};
   });
   for(const c of correspondence.filter(c=>c.char!=='人'))if(Math.max(...c.after_scores)>96||c.after_reasons.includes('uncertain_stroke_correspondence')||!safe(c.metrics))throw Error('Reference correspondence regression: '+c.char);
   const ren=correspondence.find(c=>c.char==='人');if(!ren?.automatic_native_repair&&!(ren?.cut_style==='straight'&&safe(ren.metrics)))throw Error('Native-cut repair regression: 人');
   if(!before.reviewed_unchanged||!after.reviewed_unchanged)throw Error('Production records changed during generation');
   const inventory=before.inventory,failures={};for(const c of inventory)for(const reason of c.reasons)(failures[reason]??=[]).push(c.char);
   return {size:1024,sample_count:rows.length,source:{before:before.algorithm_sha256,after:after.algorithm_sha256,catalog:after.catalog_sha256},production_records_unchanged:before.reviewed_unchanged&&after.reviewed_unchanged,inventory:{records:inventory.length,failures},summary:{correct_count_before:rows.filter(r=>r.before.count===r.expected).length,correct_count_after:rows.filter(r=>r.after.count===r.expected).length,geometry_safe_after:rows.filter(r=>r.after.count===r.expected&&safe(r.after.metrics)).length,geometry_safe_with_native_repair:rows.filter(r=>r.after.count===r.expected&&safe(r.after.native_metrics)).length},correspondence,rows};
  });
 }finally{await tab.close();}
}
