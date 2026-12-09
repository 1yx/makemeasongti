// Rebuild without the target's draft. Only the assertions read its hand repairs.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {endpointsFor,extract} from '../lib/bridge-core.mjs';
import {generate,skeleton} from '../lib/production-core.mjs';
import {bridgeKey} from '../lib/bridges/shared.mjs';
import {assertMedianLikeProduct} from './helpers/medians.mjs';
import {birdShoulders} from '../lib/bridges/short-tailed-bird.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const ctx=createContext(root,root+'data');
const candidates=createCandidates(ctx,{});
const read=path=>JSON.parse(readFileSync(root+'data/'+path));
for(const [char,slots] of Object.entries({彟:[9],氍:[10],罐:[15],雠:[0,10]})){
 test(char+' 的隹肩桥、笔序和有向中线与手修一致',async()=>{
  const input=await candidates.inputFor(char);
  const entry=candidates.entry(char);
  const plans=birdShoulders(input,skeleton(char,ctx.catalog.models),endpointsFor(input).bridges);
  assert.deepEqual(plans.map(p=>p.slot),slots);
  const actual=generate(input,entry,ctx.catalog.models,null,null,candidates.referenceFor(char),[]);
  assert.equal(actual.raw.length,entry.count);
  const draft=read('bridges/wenjin-'+char.codePointAt(0).toString(16)+'.json');
  const manual=extract({...input,preserve_bridges:draft.preserve_bridges},draft.bridges);
  const final=read('reviewed/'+char+'.json');
  const keys=new Set(actual.bridges.map(bridgeKey));
  for(const plan of plans){
   for(const cut of plan.cuts)assert.ok(keys.has(bridgeKey(cut)),bridgeKey(cut));
   assert.ok(!keys.has(bridgeKey([plan.low,plan.row])));
   for(const i of [plan.slot,plan.slot+1]){
    assert.equal(actual.raw[actual.order[i]],manual.raw[draft.order[i]],'第 '+(i+1)+' 笔轮廓');
    // 中线按轮廓量开启后与手修产物（老算法）的中线不再逐点相同：验同向、在本笔内、起收端相近。
    assertMedianLikeProduct(actual.glyph.medians[i],final.medians[i],actual.glyph.strokes[i],char+' 第 '+(i+1)+' 笔中线',{exact:true,char});
   }
  }
 });
}
