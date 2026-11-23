// Rebuild without drafts and verify the stroke arms lost in the rejected candidates.
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {generate} from '../lib/production-core.mjs';
import {bounds} from '../lib/bridges/shared.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const ctx=createContext(root,root+'data');
const candidates=createCandidates(ctx,{});
for(const char of '辉飙'){
 const entry=candidates.entry(char);
 const input={...await candidates.inputFor(char),deep_recovery:true};
 const result=generate(input,entry,ctx.catalog.models,null,candidates.confirmedBi(),
  candidates.referenceFor(char),candidates.automaticComponentsFor(char));
 assert.equal(result.glyph.strokes.length,entry.count);
 assert.deepEqual(result.reasons,[]);
 const lines=result.glyph.medians;
 const horizontal=(index,span)=>assert.ok(lines[index-1].at(-1)[0]-lines[index-1][0][0]>span,char+' 横 '+index);
 if(char==='辉'){
  horizontal(9,450);
  horizontal(11,450);
  const fold=lines[9],vertical=lines[11];
  assert.ok(fold.some(p=>p[0]<550&&p[1]<370)&&fold.at(-1)[0]>900);
  assert.ok(bounds(vertical)[2]-bounds(vertical)[0]<100&&vertical[0][1]-vertical.at(-1)[1]>500);
 }else{
  for(const [index,span] of [[1,350],[5,200],[9,180]])horizontal(index,span);
  const dot=lines[7],falling=lines[12],hook=lines[13];
  assert.ok(dot.at(-1)[0]>dot[0][0]&&dot[0][1]-dot.at(-1)[1]>50&&bounds(dot)[2]-bounds(dot)[0]<70);
  assert.ok(bounds(falling)[2]<580&&falling[0][1]-falling.at(-1)[1]>800);
  assert.ok(hook[0][0]<620&&hook[0][1]>700&&hook.some(p=>p[0]>840&&p[1]>700));
  assert.ok(Math.min(...hook.map(p=>p[1]))<40&&hook.at(-1)[1]>140);
 }
 console.log(char,entry.count,'笔，多处交叉与相邻笔方向通过');
}
