import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=name=>JSON.parse(fs.readFileSync(new URL(name,import.meta.url)));
const input=read('inputs.json'),rows=read('results.json').results,report=read('report-1024.json');
assert.equal(input.targets.length,31);
assert.equal(rows.length,31);
const source=rows.find(r=>r.char==='珌');
assert.deepEqual(source.strokes,input.source.strokes,'Self-transfer must reproduce the accepted paths exactly');
assert.deepEqual(source.medians,input.source.medians,'Self-transfer must reproduce the accepted medians exactly');
for(const row of rows.filter(r=>r.strokes)){
 assert.equal(row.strokes.length,5);assert.equal(row.medians.length,5);
 assert.ok(row.medians.every(m=>m.length>=2&&m.every(p=>p.length===2&&p.every(Number.isFinite))));
 const metrics=report.results.find(r=>r.char===row.char).native;
 assert.deepEqual(metrics.empty_strokes,[]);assert.deepEqual(metrics.fragmented_strokes,[]);
 assert.ok(metrics.missing_px<=2&&metrics.overflow_px<=2);
 assert.ok(metrics.strokes.every(s=>s.median_points_outside===0));
}
for(const char of ['䛑','𩨲']){
 const row=rows.find(r=>r.char===char);assert.equal(row.status,'needs_review');
 assert.ok(row.flags.includes('component_contour_not_isolated'));assert.equal(row.strokes,undefined,'Do not silently select a left-component stroke as a 必 dot');
}
assert.ok(rows.find(r=>r.char==='䎵').flags.includes('large_anchor_displacement'));
assert.equal(report.summary.automatic_candidates,28);
console.log('PASS: exact self-transfer, 29 five-stroke candidates, geometry, median samples, and three explicit review cases');
