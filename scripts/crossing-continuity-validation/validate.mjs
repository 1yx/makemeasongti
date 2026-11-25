// Enumerate cuts only at one crossing; keep all surrounding bridges fixed.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {extract} from '../../app/lib/bridge-core.mjs';
import {bridgeKey} from '../../app/lib/bridges/shared.mjs';
import {seamTurn} from '../../app/lib/bridges/ren-shoulder.mjs';
import {tool} from '../upstream-vector-validation/tool.mjs';

const data = new URL('../../data/', import.meta.url);
const read = path => JSON.parse(readFileSync(new URL(path, data)));
const samples = [
  // Two opposite sides of each crossing, identified in the saved bridge set.
  ['半', [[0,1], [5,6]]],
  ['耕', [[0,4], [1,3], [16,17], [15,19], [13,18], [14,20]]],
  ['什', [[0,2]]],
  ['中', [[0,4]]], // Lower horizontal of the frame; automatic reference only.
];
const sha = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const pointKey = p => p.join(',');
const sameRegions = (a,b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const median = (a,b) => (a+b)/2;

function inspectCrossing(input, saved, leftRight, trusted) {
  const sides = leftRight.map(index => saved.bridges[index].slice().sort((a,b) => b[1]-a[1]))
    .sort((a,b) => a[0][0]-b[0][0]);
  const [[tl,bl],[tr,br]] = sides;
  const corners = new Set([tl,tr,bl,br].map(pointKey));
  assert.equal(corners.size,4);
  const variants = [[tl,tr],[bl,br],[tl,bl],[tr,br],[tl,br],[bl,tr]];
  const inside = b => b.every(p => corners.has(pointKey(p)));
  const outside = saved.bridges.filter(b => !inside(b));
  const original = saved.bridges.filter(inside).map(bridgeKey);
  const savedMask = variants.reduce((m,b,i) => m + (original.includes(bridgeKey(b)) ? 2**i : 0),0);
  const left = median(tl[0],bl[0]), right = median(tr[0],br[0]);
  const top = median(tl[1],tr[1]), bottom = median(bl[1],br[1]);
  const x = median(left,right), y = median(bottom,top);
  const step = Math.min(top-bottom,right-left)/4;
  const arms = [[left-step,y],[right+step,y],[x,top+step],[x,bottom-step]];
  const cache = new Map();
  function contains(path,point) {
    if (!cache.has(path)) cache.set(path,tool.svg.convertSVGPathToPaths(path)
      .map(ring => tool.svg.getPolygonApproximation(ring,2)));
    return cache.get(path).filter(poly => tool.svg.polygonContainsPoint(poly,point)).length%2 === 1;
  }
  assert.ok(arms.every(p => contains(input.path,p)), 'Probe outside source ink');
  const candidates = [];
  let fourSides;
  for (let mask=0; mask<64; mask++) {
    const local = variants.filter((_,i) => mask & (1<<i));
    const result = extract(input,[...outside,...local]);
    const valid = result.raw.length === saved.expected_count && !result.log.some(l => l.cls==='error') &&
      result.medians.length === result.raw.length && result.medians.every(m => m?.length);
    if (!valid && mask!==15) continue;
    const angles = [];
    for (const cut of local) for (const path of result.raw) {
      const join = seamTurn(path,cut);
      if (join) for (const endpoint of [join.upper,join.lower]) {
        for (const edge of endpoint) if (Number.isFinite(edge.angle)) angles.push(edge.angle);
      }
    }
    const owners = arms.map(p => result.raw.flatMap((path,j) => contains(path,p) ? [j] : []));
    const [l,r,t,b] = owners.map(js => js[0]);
    const through = owners.every(js => js.length===1) && l===r && t===b && l!==t;
    if (mask===15) fourSides = {regions:result.raw.length, expected:saved.expected_count, through, valid};
    if (!valid) continue;
    candidates.push({mask, maxAngle:angles.length ? Math.max(...angles) : null, through,
      sameRegions:sameRegions(result.raw,saved.raw)});
  }
  const reference = candidates.find(c => c.mask===savedMask);
  assert.ok(reference?.sameRegions,'Original bridges failed to reproduce saved raw regions');
  const measured = candidates.filter(c => c.maxAngle!==null);
  function best(rows) {
    if (!rows.length) return [];
    const min = Math.min(...rows.map(c => c.maxAngle));
    return rows.filter(c => c.maxAngle <= min+1e-6).map(c => c.mask);
  }
  const angleOnly = best(measured), withOwnership = best(measured.filter(c => c.through));
  if (trusted) assert.ok(reference.through, 'Confirmed crossing fails opposite-arm test');
  const fewest = Math.min(...withOwnership.map(mask => variants.filter((_,i) => mask & (1<<i)).length));
  const preferred = withOwnership.filter(mask => variants.filter((_,i) => mask & (1<<i)).length===fewest);
  if (trusted) {
    assert.deepEqual(preferred,[savedMask],'Preferred bridges differ from confirmed bridges');
    assert.ok(candidates.filter(c => angleOnly.includes(c.mask)).every(c => c.sameRegions),
      'Equally smooth cuts disagree with confirmed regions');
  }
  return {fourSides, preferred, sideIndices:leftRight, center:[x,y], savedMask, valid:candidates.length,
    angleOnly, withOwnership, candidates:candidates.map(c => ({...c,
      maxAngle:c.maxAngle===null ? null : +c.maxAngle.toFixed(3)}))};
}

const results = samples.map(([char,crossings]) => {
  const k=char.codePointAt(0).toString(16), saved=read('auto/'+k+'.json');
  const review=read('reviews/'+k+'.json'), final=read('reviewed/'+char+'.json');
  const input=read('font-inputs/'+k+'.json');
  assert.equal(sha(final),review.glyph_sha256);
  assert.equal(sha(saved.glyph),review.glyph_sha256);
  assert.equal(input.hash,saved.hash);
  const fixtureIds = {半:'6d01950ff433cc54',耕:'7675cae78718bf6b',什:'28eca0549269923b',中:'39b97ce7cc453824'};
  assert.equal(sha(saved.bridges).slice(0,16),fixtureIds[char],'Saved bridge indices changed; recheck fixtures');
  assert.equal(review.confirmed,char!=='中','Reference review status changed; recheck fixtures');
  return {char,confirmed:review.confirmed, glyphHash:review.glyph_sha256,bridgeHash:sha(saved.bridges),
    crossings:crossings.map(pair => inspectCrossing(input,saved,pair,review.confirmed))};
});
writeFileSync(new URL('report.json',import.meta.url),JSON.stringify(results,null,2)+'\n');
for (const s of results) for(const c of s.crossings)
  console.log(s.char,c.sideIndices.join('/'),'reference',c.savedMask,'valid',c.valid,'angle',c.angleOnly,'+arms',c.withOwnership);
