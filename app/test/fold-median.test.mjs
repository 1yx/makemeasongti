// 横撇中线：追踪中线只描到「右端→汇合点→撇」（横的左段整段缺失）或在汇合处绕行（先下探再回到右端）时，
// 按区域自己量出横段（左端→右端笔头），撇段只收横带以下的点，汇合点作转折；返回时换回追踪中线原来的方向。
// 追踪中线本来可用的横撇（鲍 多 夕：左端→笔头附近→撇）不动；撇折规则不受影响（crossing-group.test.mjs 的 系 哟 绢 仍走原路径）。
import assert from 'node:assert/strict';
import {outlineMediansOn} from './helpers/medians.mjs';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {createContext} from '../server/context.mjs';
import {createCandidates} from '../server/candidates.mjs';
import {generate} from '../lib/production-core.mjs';
import {acuteFoldMedian, pieFoldDefect} from '../lib/bridges/acute-fold-median.mjs';
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const ctx=createContext(root,root+'data');
const candidates=createCandidates(ctx,{});
const inside=(region,point)=>{
 const polys=tool.svg.convertSVGPathToPaths(region).map(p=>tool.svg.getPolygonApproximation(p,4));
 return polys.filter(poly=>tool.svg.polygonContainsPoint(poly,point)).length%2===1;
};

// 鳞 第 16 笔（舛 的夕）：无草稿的深度＋语义路径，追踪中线是「右端→汇合点→撇」，横的左段缺失。
test('鳞：第 16 笔横撇中线从横的左端走到笔头再折回撇',async()=>{
 const char='鳞';
 const entry=candidates.entry(char);
 const out=generate({...await candidates.inputFor(char),deep_recovery:true,semantic_recovery:true},entry,ctx.catalog.models,null,null,
  candidates.referenceFor(char),candidates.automaticComponentsFor(char));
 assert.equal(out.raw.length,entry.count);
 const line=out.glyph.medians[15];
 assert.equal(entry.sequence[15][0],'横撇');
 // 起点在横的左端（x<560，y 在横带 310–340 内），横段向右到拐角，之后才向下走到撇尖。拐角：中线按轮廓量时是横、撇两腿的交接处（并笔区里的骨架弧，x≥600），
 // 开关关闭时的老规则走到笔头（x>670）再折回。
 assert.ok(line[0][0]<560&&line[0][1]>305&&line[0][1]<345,'起点应在横的左端：'+JSON.stringify(line[0]));
 const head=line.findIndex(p=>p[0]>(outlineMediansOn()?600:670));
 assert.ok(head>0,'应走到笔头：'+JSON.stringify(line.map(p=>p.map(Math.round))));
 assert.ok(line.slice(1,head).every(p=>p[1]>305&&Math.abs(p[1]-line[0][1])<30),'横段应在横带里');
 assert.ok(line.slice(head+1).every((p,i,a)=>!i||p[1]<=a[i-1][1]+12),'笔头之后一路向下');
 assert.ok(line.at(-1)[1]<-70&&line.at(-1)[0]<380,'终点应在撇尖');
 const region=out.raw[out.order[15]];
 assert.ok(line.slice(1,-1).every(p=>inside(region,p)),'中间采样点都应在区域内');
});

// 鱼 第 2 笔（⺈ 的横撇）：用户手修桥后的草稿路径。
const fishDraft=async()=>{
 const char='鱼';
 const entry=candidates.entry(char);
 const input=await candidates.inputFor(char);
 const bridges=[[[517.12,561.152],[547.84,561.152]],[[243.712,572.416],[190.464,514.048]],[[347.136,710.656],[366.592,741.376]],
  [[257.024,136.192],[257.024,166.912]],[[782.336,136.192],[782.336,166.912]],[[485.376,166.912],[550.912,166.912]],
  [[257.024,334.848],[257.024,365.568]],[[550.912,334.848],[550.912,365.568]],[[485.376,530.432],[550.912,530.432]],
  [[257.024,530.432],[269.312,561.152]],[[550.912,334.848],[485.376,334.848]],[[485.376,365.568],[550.912,365.568]],
  [[782.336,365.568],[782.336,334.848]],[[485.376,334.848],[485.376,365.568]]];
 const out=generate(input,entry,ctx.catalog.models,{hash:input.hash,bridges,order:[3,4,2,1,6,7,5,0],
  reversed:[false,true,true,true,true,false,false,true],auto_recovery:false},null,candidates.referenceFor(char),candidates.automaticComponentsFor(char));
 assert.equal(out.raw.length,entry.count);
 return {out,region:out.raw[out.order[1]]};
};

test('鱼：草稿路径第 2 笔横撇中线从横的左端起、不在横上来回，再折回撇',async()=>{
 const {out}=await fishDraft();
 const line=out.glyph.medians[1];
 assert.equal(out.sequence[1][0],'横撇');
 assert.ok(line[0][0]<400&&line[0][1]>700,'起点应在横的左端：'+JSON.stringify(line[0]));
 // 横段向右单调（不折返）到最右点，之后一路向下到撇尖。
 const head=line.findIndex(p=>p[0]>650);
 assert.ok(head>0,'横段应伸到笔头附近：'+JSON.stringify(line.map(p=>p.map(Math.round))));
 assert.ok(line.slice(1,head+1).every((p,i,a)=>p[0]>line[i][0]),'横段不应向左折返');
 assert.ok(line.slice(head+1).every((p,i,a)=>!i||p[1]<=a[i-1][1]+8),'折回之后一路向下：'+JSON.stringify(line.slice(head).map(p=>p.map(Math.round))));
 assert.ok(line.at(-1)[0]<540&&line.at(-1)[1]<580,'终点应在撇尖');
});

test('鱼：追踪中线在汇合处先下探再回到右端时，重建为 左端→笔头→汇合点→撇',async()=>{
 const {region}=await fishDraft();
 // 旧候选（rev aa4d3038）里保存桥后得到的追踪中线，按左→右方向给出。
 const wiggly=[[355,716],[376,726],[430,726],[484,726],[538,726],[592,726],[644,690],[699,717],[753,715],[680,723],[651,655],[600,625],[574,600],[547,575],[525,563]];
 assert.ok(pieFoldDefect(wiggly),'下探再回到右端的追踪中线应判为缺陷');
 assert.ok(!pieFoldDefect([[205,721],[222,734],[357,729],[314,650],[282,603],[268,594]]),'鲍 一笔描完的横撇不算缺陷');
 const line=acuteFoldMedian('横撇',region,wiggly);
 assert.ok(line,'应重建');
 const head=line.findIndex(p=>p[0]>740);
 assert.ok(head>0&&head<line.length-3,'应走到笔头：'+JSON.stringify(line.map(p=>p.map(Math.round))));
 assert.ok(line.slice(0,head+1).every((p,i)=>!i||p[0]>line[i-1][0]),'横段向右单调');
 assert.ok(line.slice(1,head).every(p=>Math.abs(p[1]-line[0][1])<6),'横段贴着横带中心');
 const rest=line.slice(head+1);
 const joint=rest.findIndex(p=>p[1]<700);
 assert.ok(joint>0&&joint<=4,'笔头之后先回到汇合点再折下：'+JSON.stringify(rest.map(p=>p.map(Math.round))));
 assert.ok(rest.slice(joint).every((p,i,a)=>!i||p[1]<=a[i-1][1]+8),'撇段一路向下');
 assert.ok(line.slice(1,-1).every(p=>inside(region,p)),'中间采样点都应在区域内');
 // 追踪中线反方向给出时，返回的也是反方向（reversed 标志按原方向算）。
 const back=acuteFoldMedian('横撇',region,[...wiggly].reverse());
 assert.deepEqual(back,[...line].reverse());
});
