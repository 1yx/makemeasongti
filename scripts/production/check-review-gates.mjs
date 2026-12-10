// Replay the original human-labelled cohort without changing its candidates.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {launchBrowser,withStaticServer} from '../validation-browser.mjs';
import {bounds,fit} from '../../app/lib/bridges/shared.mjs';
import {skeleton} from '../../app/lib/bridges/skeleton.mjs';
import {misplacedCrossing} from '../../app/lib/bridges/crossing-ownership.mjs';
import {strokeReview} from '../../app/lib/bridges/stroke-review.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const read=p=>JSON.parse(fs.readFileSync(root+p));
const catalog=read('data/catalog.json');
const pass='所斜斟斯新棘歧氓瓴瓻甑甗甥疏皕胡虤融谿豨赧赫靛韧韫韬鸵';
const fail='懿朔毓毫牍瓶甄畅疆疑皱皲繇罅耀舐舔舛艳虓衄豌豫赣赪辉辟釉飘飙鼽鼾';
const falsePositives=[],falseNegatives=[],changed=[],unchanged=[];
await withStaticServer(0,async origin=>{
 const browser=await launchBrowser();
 try{
  const page=await browser.newPage();
  await page.goto(origin+'/scripts/technical-validation/geometry.js');
  for(const char of pass+fail){
   const glyph=JSON.parse(execFileSync('git',['show','d48c31b9:data/reviewed/'+char+'.json'],{cwd:root}));
   const code=char.codePointAt(0).toString(16);
   const input=read('data/font-inputs/'+code+'.json');
   if(fail.includes(char)){
    const current=read('data/auto/'+code+'.json').glyph;
    const differs=JSON.stringify(current.strokes)!==JSON.stringify(glyph.strokes)||
      JSON.stringify(current.medians)!==JSON.stringify(glyph.medians);
    (differs?changed:unchanged).push(char);
   }
   // 播放覆盖面积只作诊断打印；门禁不再看它（OpenSpec median-bridge-witness），复看与否只按参考形状的可疑笔与交叉归属
   const uncovered=await page.evaluate(async ({path,medians})=>{
    const {rasterize,uncoveredByMedians}=await import('/scripts/technical-validation/geometry.js');
    return uncoveredByMedians(rasterize([path],1024),medians,1024);
   },{path:input.path,medians:glyph.medians});
   const ref='vendor/makemeahanzi-medians/'+char+'.json';
   const reference=fs.existsSync(root+ref)?read(ref).medians:null;
   const atoms=skeleton(char,catalog.models),box=bounds(atoms.flatMap(a=>a.points));
   const guide=atoms.map(a=>fit(a.points,box,[0,900,1024,-124]));
   const gate=strokeReview(glyph,catalog.characters[char].sequence,reference,guide);
   const crossing=misplacedCrossing(glyph,catalog.characters[char].sequence);
   const blocked=gate.requires_review||!!crossing;
   if('朔衄'.includes(char)){
    const final=read('data/reviewed/'+char+'.json');
    assert.deepEqual([crossing.horizontal+1,crossing.vertical+1],char==='朔'?[4,6]:[9,8]);
    assert.equal(misplacedCrossing(final,catalog.characters[char].sequence),false);
    execFileSync(process.execPath,['scripts/production/check-generated.mjs',char,'--bridges'],{cwd:root});
   }
   console.log(char,uncovered,blocked?'复看':'放行',gate.suspect_strokes.join(','));
   if(pass.includes(char)&&blocked)falsePositives.push(char);
   if(fail.includes(char)&&!blocked)falseNegatives.push(char);
  }
 }finally{await browser.close();}
});
console.log('与退回版本逐笔对照，已变化',changed.length,changed.join(''),'仍相同',unchanged.length,unchanged.join(''));
console.log('已确认组误拦',falsePositives,'待修组漏检',falseNegatives);
assert.equal(falsePositives.length,0);
assert.deepEqual(falseNegatives,[]);
for(const char of '罅飘鼾釉')assert.ok(!falseNegatives.includes(char));

execFileSync(process.execPath,['app/test/crossing-group.test.mjs'],{cwd:root,stdio:'inherit'});
