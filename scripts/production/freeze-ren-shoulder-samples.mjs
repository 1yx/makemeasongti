// 冻结单人旁撇竖接缝的标定样本：人工核实的普通亻（亿、仁、什）与隹肩（彟、氍、罐、雠两侧），
// 受控构造的普通亻错误配对与合法衬线切口，相邻撇竖分属不同部件的字，以及未参与调参的同类字。
//   node scripts/production/freeze-ren-shoulder-samples.mjs [--out scripts/production/ren-shoulder-samples-<date>.json]
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createContext} from '../../app/server/context.mjs';
import {createCandidates} from '../../app/server/candidates.mjs';
import {canApprove} from '../../app/lib/review-policy.mjs';
import {endpointsFor,extract} from '../../app/lib/bridge-core.mjs';
import {skeleton} from '../../app/lib/bridges/skeleton.mjs';
import {birdShoulders} from '../../app/lib/bridges/short-tailed-bird.mjs';
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const args=process.argv.slice(2);
const out=path.resolve(root,args.find((a,i)=>args[i-1]==='--out')||`scripts/production/ren-shoulder-samples-${new Date().toISOString().slice(0,10).replace(/-/g,'')}.json`);
if(!out.startsWith(path.join(root,'scripts','production')+path.sep))throw Error('输出位置须在 scripts/production 内');
const ctx=createContext(root,path.join(root,'data'));
const {catalog,hash,read,files}=ctx;
const candidates=createCandidates(ctx,{canApprove});
const edgesOf=p=>tool.svg.convertSVGPathToPaths(p).flat();
const onPath=(path,p)=>edgesOf(path).some(e=>!e.control&&(JSON.stringify(e.start)===JSON.stringify(p)||JSON.stringify(e.end)===JSON.stringify(p)));
const HUMAN=[['亿',[0]],['仁',[0]],['什',[0]],['彟',null],['氍',null],['罐',null],['雠',null]];

const instances=[];
for(const [char,forcedSlots] of HUMAN){
 const entry=candidates.entry(char),input=await candidates.inputFor(char),c=candidates.stored(char),review=read(files(char,'reviews')),final=read(path.join(root,'data/reviewed',char+'.json'));
 const {endpoints,bridges:native}=endpointsFor(input),E=endpoints.map(e=>e.point);
 const label=p=>{const i=E.findIndex(q=>JSON.stringify(q)===JSON.stringify(p));return i<0?null:i+1;};
 const slots=forcedSlots??birdShoulders(input,skeleton(char,catalog.models),native).map(p=>p.slot);
 for(const slot of slots){
  const rP=c.order[slot],rV=c.order[slot+1],pP=c.raw[rP],pV=c.raw[rV];
  const shared=c.bridges.filter(b=>onPath(pP,b[0])&&onPath(pP,b[1])&&onPath(pV,b[0])&&onPath(pV,b[1]));
  instances.push({char,kind:forcedSlots?'亻':'隹肩',slot_pie:slot,slot_shu:slot+1,regions:[rP,rV],
   seam:shared.map(b=>({endpoints:b.map(label),points:b})),
   review:{decision:review?.decision,confirmed:review?.confirmed,revision:review?.revision,product_sha256:final?hash(JSON.stringify(final)):null},
   candidate:{revision:c.revision,method:c.method,bridges:c.bridges.length},
   medians:{pie:c.glyph.medians[slot],shu:c.glyph.medians[slot+1]}});
 }
}

// 受控构造（亿）：合法衬线切口与错误配对，只记录桥集与提取结果，不改任何数据。
const controlled=[];
{
 const char='亿',entry=candidates.entry(char),input=await candidates.inputFor(char),c=candidates.stored(char);
 const {endpoints,bridges:native}=endpointsFor(input),E=endpoints.map(e=>e.point);
 const label=p=>{const i=E.findIndex(q=>JSON.stringify(q)===JSON.stringify(p));return i<0?null:i+1;};
 const seam=instances.find(i=>i.char===char).seam[0].points;
 const key=b=>b.map(p=>JSON.stringify(p)).sort().join('|');
 const base=c.bridges.filter(b=>key(b)!==key(seam));
 const rP=c.order[0],pP=c.raw[rP],rV=c.order[1],pV=c.raw[rV];
 // 竖区域上与缝上端相连、不属缝本身的边：其另一端作为错误配对的替代上端（撇右缘沿竖顶多出楔形，竖顶被斜切）。
 const top=seam[0],bottom=seam[1];
 const incident=edgesOf(pV).filter(e=>!e.control&&(JSON.stringify(e.start)===JSON.stringify(top)||JSON.stringify(e.end)===JSON.stringify(top))&&![JSON.stringify(e.start),JSON.stringify(e.end)].includes(JSON.stringify(bottom)));
 const topOther=incident[0]?(JSON.stringify(incident[0].start)===JSON.stringify(top)?incident[0].end:incident[0].start):null;
 // 撇起笔衬线的两个角（合法装饰，转角大，但不是肩部）。
 const serifCorners=E.filter(p=>onPath(pP,p)&&p[1]>top[1]+150).sort((a,b)=>b[0]-a[0]).slice(0,2).map(p=>({label:label(p),point:p}));
 const variants={
  serif:{why:'撇起笔衬线两角（合法装饰，转角大）：肩部测量不得把起笔衬线当作共边端点',bridge:null,corners:serifCorners},
  wrong_pairing:{why:'竖区域上另一条与缝上端相连的边端点与原下端配对：撇右缘沿竖顶多出楔形（尖折），竖顶被斜切',bridge:topOther?[topOther,bottom]:null,alternative:incident.map(e=>({start:label(e.start),end:label(e.end)}))},
 };
 for(const [name,v] of Object.entries(variants)){
  if(v.bridge===null&&v.corners){controlled.push({char,name,why:v.why,serif_corners:v.corners});continue;}
  if(!v.bridge){controlled.push({char,name,why:v.why,status:'构造失败：端点未找到',alternatives:v.alternative});continue;}
  const bridges=[...base,v.bridge];
  try{const r=extract({...input,preserve_bridges:[]},bridges);
   controlled.push({char,name,why:v.why,bridge:{endpoints:v.bridge.map(label),points:v.bridge},seam_removed:{endpoints:seam.map(label),points:seam},
    result:{regions:r.raw.length,errors:r.log.filter(l=>l.cls==='error').map(l=>l.message),
     medians:r.raw.map((p,i)=>({region:i,pie:r.medians[i]?.[0]?.[0]>300&&r.medians[i]?.[0]?.[1]>700,median:r.medians[i]})).filter(m=>m.pie||m.region===rV).map(m=>({region:m.region,pie:m.pie,points:m.median?.length,start:m.median?.[0]?.map(Math.round)}))}});
  }catch(e){controlled.push({char,name,why:v.why,bridge:{endpoints:v.bridge.map(label),points:v.bridge},status:'提取失败：'+e.message});}
 }
}

// 相邻撇竖分属不同部件的 ⿰ 字（骨架路径不同），取 GSC 字。
const differentComponent=[];
for(const [char,e] of Object.entries(catalog.characters)){
 if(!e.tier||catalog.models[char]?.glyph?.operator!=='⿰')continue;
 let atoms;try{atoms=skeleton(char,catalog.models);}catch{continue;}
 for(let i=0;i+1<atoms.length;i++)if(atoms[i].feature==='撇'&&atoms[i+1].feature==='竖'&&String(atoms[i].path)!==String(atoms[i+1].path)){
  differentComponent.push({char,tier:e.tier,slot_pie:i,slot_shu:i+1,paths:[String(atoms[i].path),String(atoms[i+1].path)],status:read(files(char,'auto'))?.status??'not_generated',review:read(files(char,'reviews'))?.decision??null});
 }
}

// 未参与调参的同类字：含亻左旁的 GSC ⿰ 字（排除标定字）按码点取 60 个；骨架含隹肩（撇竖同部件且部件名含隹）的 GSC ⿰ 字全部列出。
const calibrated=new Set(HUMAN.map(h=>h[0]));
const renTargets=Object.entries(catalog.characters).filter(([char,e])=>e.tier&&catalog.models[char]?.glyph?.operator==='⿰'&&catalog.models[char].glyph.operandList?.[0]==='亻'&&!calibrated.has(char)).map(([char])=>char);
const uncalibratedRen=renTargets.filter((_,i)=>i%Math.ceil(renTargets.length/60)===0).slice(0,60).map(char=>({char,tier:catalog.characters[char].tier,review:read(files(char,'reviews'))?.decision??null,status:read(files(char,'auto'))?.status??'not_generated'}));
const birdTargets=[];
for(const [char,e] of Object.entries(catalog.characters)){
 if(!e.tier||calibrated.has(char)||catalog.models[char]?.glyph?.operator!=='⿰')continue;
 let atoms;try{atoms=skeleton(char,catalog.models);}catch{continue;}
 const slots=atoms.flatMap((a,i)=>a.feature==='撇'&&String(a.path).includes('隹')&&atoms[i+1]?.feature==='竖'&&String(atoms[i+1].path)===String(a.path)?[i]:[]);
 if(slots.length)birdTargets.push({char,tier:e.tier,slots,review:read(files(char,'reviews'))?.decision??null,status:read(files(char,'auto'))?.status??'not_generated'});
}
const manifest={schema:1,generated_at:new Date().toISOString(),git:process.env.GIT_HEAD??null,
 human_verified:instances,controlled,different_component:differentComponent.slice(0,40),
 uncalibrated:{ren_left:uncalibratedRen,ren_left_population:renTargets.length,bird_shoulder:birdTargets}};
fs.writeFileSync(out,JSON.stringify(manifest,null,1));
console.log(`人工核实 ${instances.length} 处（亻 ${instances.filter(i=>i.kind==='亻').length}、隹肩 ${instances.filter(i=>i.kind==='隹肩').length}）；受控构造 ${controlled.length}；相邻撇竖分属不同部件 ${differentComponent.length} 字（记录前 ${Math.min(40,differentComponent.length)}）；未调参同类字：亻左旁 ${uncalibratedRen.length}/${renTargets.length}，隹肩 ${birdTargets.length} 字`);
console.log(`已写出 ${path.relative(root,out)}`);
