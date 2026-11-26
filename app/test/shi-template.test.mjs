import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {extract,endpointsFor} from '../lib/bridge-core.mjs';
import {applyComponentBridge} from '../lib/bridges/left-ren-template.mjs';
import {generate} from '../lib/production-core.mjs';
import {contains} from '../../scripts/stroke-junction-validation/lib.mjs';

// 只把饥的人工记录放进内存：模板来源固定为饥，不受实时人工进度影响。
const root=fileURLToPath(new URL('../../',import.meta.url)),dir=path.join(root,'data');
const ctx=createContext(root,dir),read=ctx.read,records=new Map();
ctx.read=file=>records.get(file)??(file.startsWith(path.join(dir,'reviews')+path.sep)?null:read(file));
const candidates=createCandidates(ctx,{});
const ji=read(path.join(dir,'auto','饥'.codePointAt(0).toString(16)+'.json'));
const jiReview=read(path.join(dir,'reviews','饥'.codePointAt(0).toString(16)+'.json'));
records.set(ctx.files('饥','auto'),ji);
records.set(ctx.files('饥','reviews'),{...jiReview,decision:'reviewed_pass',confirmed:true,revision:ji.revision});
records.set(path.join(dir,'reviewed','饥.json'),ji.glyph);
const template=candidates.componentFor('饮','饥',0,0);
const build=async char=>generate({...await candidates.inputFor(char),deep_recovery:true},candidates.entry(char),ctx.catalog.models,null,null,candidates.referenceFor(char),[template]);
const region=(out,k)=>out.raw[out.order[k]];

test('饥→饣@0 模板在饮、饭、饲、饴的原生桥上都能匹配（范围含竖提轮廓，横撇回落按来源衡量）',async()=>{
 for(const char of ['饮','饭','饲','饴']){
  const input={...await candidates.inputFor(char),cut_style:'straight'},native=endpointsFor(input).bridges;
  const match=applyComponentBridge(input,native,template,extract(input,native));
  assert.ok(match,char+' 应匹配饥模板');
  assert.equal(match.order.length,3);
 }
});

test('饮：采用饥模板后撇、横撇、竖提各归各笔，第 1 笔不再携带横段',async()=>{
 const out=await build('饮');
 assert.ok(out.component_templates?.some(t=>t.char==='饥'&&t.slot===0),'实际采用饥→饣@0');
 assert.ok(out.glyph.medians[0][0][1]>800&&out.glyph.medians[0].at(-1)[0]<80,'撇自上而下到左下');
 assert.ok(Math.max(...out.glyph.medians[0].map(p=>p[0]))<330,'撇不含横的右段');
 assert.ok(Math.max(...out.glyph.medians[1].map(p=>p[0]))>340&&out.glyph.medians[1].at(-1)[1]<520,'横撇到横头右端再回落');
 assert.ok(out.glyph.medians[2].at(-1)[0]>350&&out.glyph.medians[2].at(-1)[1]<230,'竖提收笔向右上');
 const r1=region(out,0),r2=region(out,1);
 assert.ok(contains(r1,[150,800])&&!contains(r2,[150,800]),'撇区域含撇身');
 assert.ok(contains(r2,[370,665])&&!contains(r1,[370,665]),'横的右段归横撇');
});
