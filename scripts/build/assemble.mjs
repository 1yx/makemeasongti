// 4.3: assemble build/gsc_tier_{1,2,3}.txt from accepted glyphs in data/reviewed/.
// One compact JSON per line, fields exactly {char, strokes, medians} (makemeahanzi
// graphics.txt shape). Non-GSC regression characters are excluded.
// Run: node scripts/build/assemble.mjs   (writes build/ + build/coverage.json)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {judgeAcceptance} from '../../app/lib/bridges/acceptance-judgment.mjs';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const read=p=>JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
const tiers={};
for(const tier of [1,2,3]){
 const file=path.join(root,'vendor/gsc',`gsc_tier_${tier}.txt`);
 tiers[tier]=fs.readFileSync(file,'utf8').split('\n').map(l=>l.trim().split(/\s+/).at(-1)).filter(Boolean);
}
const reviewedDir=path.join(root,'data/reviewed');
const accepted=new Map();
const {characters}=read('data/catalog.json');
for(const f of fs.readdirSync(reviewedDir)){
 if(!f.endsWith('.json'))continue;
 const g=read(path.join('data/reviewed',f));
 const reviewPath=path.join('data/reviews',g.char.codePointAt(0).toString(16)+'.json');
 const review=fs.existsSync(path.join(root,reviewPath))?read(reviewPath):null;
 // 只组装有效验收：决定为 reviewed_pass／automatic_pass、验收哈希与产物一致；未人工确认的自动产物再用共享判定重算交叉归属。
 // 人工退回或历史复判改写为 needs_review 的产物文件保留作对照，但不发布。几何与日志证据不在此处补测。
 if(!review||!['reviewed_pass','automatic_pass'].includes(review.decision))continue;
 if(review.glyph_sha256!==crypto.createHash('sha256').update(JSON.stringify(g)).digest('hex'))continue;
 const crossing=judgeAcceptance({char:g.char,glyph:g,sequence:characters[g.char]?.sequence??[]}).crossing;
 if(!review.confirmed&&crossing)continue;
 accepted.set(g.char,g);
}
const lines={1:[],2:[],3:[]},missing={1:[],2:[],3:[]};
for(const [tier,chars] of Object.entries(tiers)){
 for(const char of chars){
  const g=accepted.get(char);
  if(g)lines[tier].push(JSON.stringify({char,strokes:g.strokes,medians:g.medians}));
  else missing[tier].push(char);
 }
}
fs.mkdirSync(path.join(root,'build'),{recursive:true});
const manifest={generated_at:new Date().toISOString(),
 totals:Object.fromEntries([1,2,3].map(t=>[t,{target:tiers[t].length,accepted:lines[t].length,missing:missing[t].length}])),
 accepted_total:0,target_total:0};
for(const tier of [1,2,3]){
 const file=path.join(root,'build',`gsc_tier_${tier}.txt`);
 fs.writeFileSync(file,lines[tier].join('\n')+(lines[tier].length?'\n':''));
 manifest.accepted_total+=lines[tier].length;manifest.target_total+=tiers[tier].length;
}
manifest.missing_chars=missing;
fs.writeFileSync(path.join(root,'build','coverage.json'),JSON.stringify(manifest,null,1));
console.log(JSON.stringify({...manifest,missing_chars:undefined},null,1));
