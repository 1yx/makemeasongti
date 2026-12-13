import assert from 'node:assert/strict';
import fs from 'node:fs';
import {applyExtraEndpoints,bridgeAbove,bridgeToward,extract} from '../lib/bridge-core.mjs';

const input=JSON.parse(fs.readFileSync(new URL('../../data/font-inputs/77dc.json',import.meta.url)));
const support=[[307.2,473.088],[225.28,473.088]],source=[242.688,329.728];
const cuts=[[[718.848,771.072],[733.184,807.936]],support,[[299.008,611.328],[282.624,626.688]]];
const hit=bridgeAbove(source, cuts);
assert.deepEqual(hit,{point:[242.688,473.088],bridge:support});
const withPoint=applyExtraEndpoints(input,[{...hit,projection:'up'}]);
const before=extract(input,cuts);
const after=extract(withPoint,[...cuts,[source,hit.point]]);
assert.equal(before.raw.length,8);
assert.equal(after.raw.length,9);
assert.equal(before.raw.filter(p=>after.raw.includes(p)).length,7);
assert.ok(after.medians.every(Boolean));
assert.equal(after.log.length,0);
assert.deepEqual(extract(withPoint,cuts).raw,before.raw);
assert.throws(()=>bridgeAbove([242.688,850],cuts),/正上方没有/);

// 向下／向左／向右建桥：同一条射线换个方向，取该方向上最近的桥；接头按方向记 projection，提取时同样只切开含出发端点的那块区域
const below=[[225.28,200],[307.2,200]],right=[[500,300],[500,400]],left=[[100,300],[100,400]];
assert.deepEqual(bridgeToward(source,[below,right,left],'down'),{point:[242.688,200],bridge:below});
assert.deepEqual(bridgeToward(source,[below,right,left],'right'),{point:[500,329.728],bridge:right});
assert.deepEqual(bridgeToward(source,[below,right,left],'left'),{point:[100,329.728],bridge:left});
// 背后的桥不算：support 在 source 头顶上，向下、向右、向左都碰不到它
assert.throws(()=>bridgeToward(source,[support],'down'),/正下方没有/);
assert.throws(()=>bridgeToward([242.688,850],[support],'right'),/正右方没有/);
assert.throws(()=>bridgeToward([242.688,850],[support],'left'),/正左方没有/);
// 提取与方向无关：同一个接头（support 上的命中点）记成 down／left／right，加桥后同样只切开一块（9 个区域、无错）
for(const dir of ['down','left','right']){
 const withDir=applyExtraEndpoints(input,[{...hit,projection:dir}]);
 const out=extract(withDir,[...cuts,[source,hit.point]]);
 assert.equal(out.raw.length,9,dir);
 assert.equal(out.log.length,0,dir);
 assert.ok(out.medians.every(Boolean),dir);
}
console.log('projected-bridge: 四个方向的投影建桥');
