// Hold the surrounding bridges fixed and reconstruct the joint between 横撇 and 竖钩.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {endpointsFor,extract} from '../../app/lib/bridge-core.mjs';
import {outlineEdges,seamTurn} from '../../app/lib/bridges/ren-shoulder.mjs';
import {tool} from '../upstream-vector-validation/tool.mjs';

const read = p => JSON.parse(readFileSync(new URL('../../data/'+p,import.meta.url)));
const hash = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const distance = (a,b) => Math.hypot(a[0]-b[0],a[1]-b[1]);
const key = b => b.map(String).sort().join('|');
const round = n => +n.toFixed(2);

function load(char) {
  const code = char.codePointAt(0).toString(16);
  const saved = read('auto/'+code+'.json'), input = read('font-inputs/'+code+'.json');
  const review = read('reviews/'+code+'.json'), final = read('reviewed/'+char+'.json');
  assert.ok(review.confirmed && ['automatic_pass','reviewed_pass'].includes(review.decision));
  assert.equal(hash(final),review.glyph_sha256);
  assert.equal(hash(saved.glyph),review.glyph_sha256);
  assert.equal(input.hash,saved.hash);
  assert.deepEqual(saved.sequence.slice(0,3).map(s=>s[0]),['横撇','竖钩','横']);
  // This experiment targets left 子. Register its upper horizontal edge in the uncut font.
  const rails = outlineEdges(input.path).filter(e=>!e.curve && e.start[1]===e.end[1] &&
    e.start[1]>650 && Math.min(e.start[0],e.end[0])<150 && Math.abs(e.start[0]-e.end[0])>120);
  assert.equal(rails.length,2);
  const rail = rails.sort((a,b)=>b.start[1]-a.start[1])[0];
  const origin = [Math.min(rail.start[0],rail.end[0]),rail.start[1]];
  return {char,input,saved,origin,width:distance(rail.start,rail.end),glyphHash:review.glyph_sha256};
}
function turn(path,bridge) {
  const join=seamTurn(path,bridge);
  return join ? [...join.upper,...join.lower].map(e=>e.angle).filter(Number.isFinite) : [];
}
function contains(path,p) {
  const contours=tool.svg.convertSVGPathToPaths(path);
  return contours.filter(c=>tool.svg.polygonContainsPoint(tool.svg.getPolygonApproximation(c,2),p)).length%2===1;
}
function experiment(source,target) {
  const scale=target.width/source.width;
  const project=p=>p.map((v,i)=>target.origin[i]+scale*(v-source.origin[i]));
  const median=source.saved.glyph.medians[0].map(project);
  const [first,second]=source.saved.order.slice(0,2).map(i=>source.saved.raw[i]);
  const seams=source.saved.bridges.filter(b=>turn(first,b).length && turn(second,b).length);
  assert.equal(seams.length,1);
  const sourceBridge=seams[0].map(project);
  const hookMedian=source.saved.glyph.medians[1];
  const hookProbes=hookMedian.slice(1,-1).map(project);
  const tip=median.at(-1);
  const elbow=median.reduce((a,b)=>a[0]>b[0]?a:b);
  const middle=(a,b)=>a.map((v,i)=>(v+b[i])/2);
  const probes=[middle(median[0],elbow),elbow,middle(elbow,tip)];
  const near=p=>distance(p,tip)<90;
  const local=target.saved.bridges.filter(b=>b.every(near));
  assert.equal(local.length,1);
  const outside=target.saved.bridges.filter(b=>b!==local[0]);
  const points=[...new Map(endpointsFor(target.input).endpoints.map(e=>[String(e.point),e.point])).values()].filter(near);
  const rows=[];
  for(let i=0;i<points.length;i++) for(let j=0;j<i;j++){
    const bridge=[points[i],points[j]];
    const r=extract(target.input,[...outside,bridge]);
    if(r.raw.length!==target.saved.expected_count || r.log.some(l=>l.cls==='error') ||
       r.medians.length!==r.raw.length || r.medians.some(m=>!m?.length))continue;
    const owners=r.raw.filter(p=>probes.every(q=>contains(p,q)));
    const angles=r.raw.flatMap(p=>turn(p,bridge));
    const held=owners.length===1 && turn(owners[0],bridge).length>0;
    const hookScores=r.raw.map(p=>hookProbes.filter(q=>contains(p,q)).length);
    const hookOwners=r.raw.filter((_,k)=>hookScores[k]>0 && hookScores[k]===Math.max(...hookScores));
    const shared=held && hookOwners.length===1 && hookOwners[0]!==owners[0] && turn(hookOwners[0],bridge).length>0;
    // Compare the cut vector up to translation and endpoint reversal.
    const vector=([a,b])=>[a[0]-b[0],a[1]-b[1]];
    const expected=vector(sourceBridge), actual=vector(bridge);
    const vectorError=Math.min(distance(actual,expected),distance(actual,expected.map(v=>-v)));
    rows.push({bridge,shared,vectorError:round(vectorError),human:key(bridge)===key(local[0]),sameRegions:hash([...r.raw].sort())===hash([...target.saved.raw].sort()),
      ownsSegmentsAndCut:held,maxAngle:angles.length?round(Math.max(...angles)):null,
      endDistance:round(distance(tip,middle(...bridge)))});
  }
  const gold=rows.find(r=>r.human);
  assert.ok(gold?.sameRegions);
  const eligible=rows.filter(r=>r.ownsSegmentsAndCut).sort((a,b)=>a.endDistance-b.endDistance);
  const rank=gold.ownsSegmentsAndCut?1+eligible.filter(r=>r.endDistance<gold.endDistance).length:null;
  const comparable=eligible.filter(r=>r.shared);
  const shapeRank=gold.shared?1+comparable.filter(r=>r.vectorError<gold.vectorError).length:null;
  const shapeTies=comparable.filter(r=>r.vectorError===gold.vectorError).length;
  return {sourceHash:source.glyphHash,shapeRank,shapeTies,sourceBridge,hookProbes,source:source.char,target:target.char,targetHash:target.glyphHash,tip,probes,points:points.length,
    testedPairs:points.length*(points.length-1)/2,rank,ties:eligible.filter(r=>r.endDistance===gold.endDistance).length,rows};
}
const cases=['孺','孩','孙'].map(load);
const results=cases.flatMap(s=>cases.filter(t=>t!==s).map(t=>experiment(s,t)));
for(const r of results) {
  console.log(r.source,'→',r.target,'合格候选',r.rows.length,'中心距离名次',r.rank,'切口向量名次',r.shapeRank,'同分',r.shapeTies);
  assert.equal(r.shapeRank,1);
  assert.equal(r.shapeTies,1);
}
writeFileSync(new URL('report.json',import.meta.url),JSON.stringify(results,null,2)+'\n');
