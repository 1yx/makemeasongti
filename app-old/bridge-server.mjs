import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {extract,endpointsFor,validateBridges,mergePieces} from './bridge-core.mjs';
import {generate} from './production-core.mjs';
import {validateManual} from './manual-core.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),port=Number(process.env.BRIDGE_PORT||4402);
const dir=process.env.BRIDGE_DATA_DIR||path.join(root,'data/bridges');
const cases=JSON.parse(fs.readFileSync(path.join(root,'scripts/upstream-vector-validation/inputs.json'),'utf8')).map((c,i)=>({...c,id:String(i),hash:crypto.createHash('sha256').update(c.path).digest('hex')}));
const endpoints=new Map(cases.map(c=>[c.id,endpointsFor(c)]));
const catalogFile=path.join(root,'data/catalog.json'),catalog=fs.existsSync(catalogFile)?JSON.parse(fs.readFileSync(catalogFile,'utf8')):null;
function addCharacter(char){
 if(typeof char!=='string'||[...char].length!==1)throw Error('未知字形');
 let input=cases.find(c=>c.char===char&&c.font==='WenJin');if(input)return input;
 const code=char.codePointAt(0).toString(16),file=path.join(root,'data/font-inputs',code+'.json'),catalogFile=path.join(root,'data/catalog.json');
 if(!fs.existsSync(file)||!fs.existsSync(catalogFile))throw Error('请先在自动生成页准备该字');
 const cached=JSON.parse(fs.readFileSync(file,'utf8')),entry=JSON.parse(fs.readFileSync(catalogFile,'utf8')).characters[char];
 if(!entry||cached.char!==char)throw Error('未知字形');
 input={...cached,id:'production-'+code,expected_count:entry.count};cases.push(input);endpoints.set(input.id,endpointsFor(input));return input;
}
function findCase(id){return cases.find(c=>c.id===id)||(/^production-[0-9a-f]{1,6}$/.test(id||'')?addCharacter(String.fromCodePoint(parseInt(id.slice(11),16))):null);}
function state(input,saved){const bridges=saved?.bridges||endpoints.get(input.id).bridges;validateBridges(bridges,endpoints.get(input.id).endpoints);
 const cap_precision=saved?.cap_precision||'native';if(!['native','legacy_integer'].includes(cap_precision))throw Error('笔端精度设置无效');
 const cut_style=saved?.cut_style||'straight';if(!['straight','rounded'].includes(cut_style))throw Error('切口样式无效');
 input={...input,cap_precision,cut_style};
 const auto_recovery=saved?.auto_recovery??true;if(typeof auto_recovery!=='boolean')throw Error('自动切分设置无效');
 const key=b=>b.map(p=>p.join(',')).sort().join('|'),preserved=cut_style==='straight'?bridges:(saved?.preserve_bridges||[]);validateBridges(preserved,endpoints.get(input.id).endpoints);
 const active=new Set(bridges.map(key)),preserve_bridges=preserved.filter(b=>active.has(key(b)));
 const result=extract({...input,preserve_bridges},bridges);const n=result.raw.length;
 const entry=catalog?.characters[input.char];
 const defaults=entry&&n===entry.count&&(!saved?.order||!saved?.reversed)?generate(input,entry,catalog.models,{hash:input.hash,bridges,preserve_bridges,cap_precision,cut_style,auto_recovery:false}):null;
 const order=saved?.order??defaults?.order??Array.from({length:n},(_,i)=>i),reversed=saved?.reversed??defaults?.reversed??Array(n).fill(false);
 if(order.length!==n||new Set(order).size!==n||order.some(i=>!Number.isInteger(i)||i<0||i>=n)||reversed.length!==n||reversed.some(x=>typeof x!=='boolean'))throw Error('笔顺或方向数据无效');
 return {...input,...result,bridges,preserve_bridges,auto_recovery,order,reversed,reference:saved?.reference||null,endpoints:endpoints.get(input.id).endpoints.map(e=>({point:e.point,corner:e.corner})),review:'pending',automatic_bridges:endpoints.get(input.id).bridges};}
function file(input){return path.join(dir,`${input.font==='WenJin'?'wenjin':'arphic'}-${input.char.codePointAt(0).toString(16)}.json`);}
function read(input){
 const p=file(input),record=fs.existsSync(p)?JSON.parse(fs.readFileSync(p,'utf8')):null;
 if(record&&record.hash!==input.hash)throw Error('字形来源已变化，请先备份旧草稿');
 const candidateFile=path.join(process.env.PRODUCTION_DATA_DIR||path.join(root,'data'),'auto',input.char.codePointAt(0).toString(16)+'.json');
 const candidate=fs.existsSync(candidateFile)?JSON.parse(fs.readFileSync(candidateFile,'utf8')):null;
 if(candidate?.hash===input.hash&&candidate.status!=='failed'&&(!record||candidate.method==='median_guided_bridge'&&'recovery_from_draft' in candidate&&candidate.recovery_from_draft===(record.updated_at||null)))return candidate;
 return record;
}
function write(input,s){fs.mkdirSync(dir,{recursive:true});const p=file(input),tmp=p+'.tmp';fs.writeFileSync(tmp,JSON.stringify({id:input.id,char:input.char,font:input.font,hash:input.hash,bridges:s.bridges,preserve_bridges:s.preserve_bridges,cap_precision:s.cap_precision,cut_style:s.cut_style,auto_recovery:s.auto_recovery,order:s.order,reversed:s.reversed,reference:s.reference,updated_at:new Date().toISOString()},null,2));fs.renameSync(tmp,p);}
const server=http.createServer(async(req,res)=>{
 const send=(data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
 try{
  const url=new URL(req.url,'http://localhost');
  if(req.method==='GET'&&url.pathname==='/api/cases'){if(url.searchParams.get('char'))addCharacter(url.searchParams.get('char'));send(cases.map(({path,hash,contours,...c})=>c));return;}
  if(req.method==='GET'&&url.pathname==='/api/state'){const input=findCase(url.searchParams.get('id'));if(!input)throw Error('未知字形');send(state(input,read(input)));return;}
  if(req.method==='GET'&&url.pathname==='/api/manual'){
   const char=url.searchParams.get('char');const input=char?findCase('production-'+char.codePointAt(0).toString(16)):null;
   if(!input)throw Error('请先在自动生成页准备该字');
   const p=path.join(path.dirname(dir),'manual',input.char.codePointAt(0).toString(16)+'.json');
   const record=fs.existsSync(p)?JSON.parse(fs.readFileSync(p,'utf8')):null;
   if(record&&record.hash!==input.hash)throw Error('人工记录与当前轮廓不一致，请重新确认后保存');
   send({id:input.id,manual:record});return;
  }
  if(req.method==='POST'&&url.pathname==='/api/manual'){
   if(new URL(req.headers.origin||'http://invalid').host!==req.headers.host){send({error:'请求来源无效'},403);return;}
   const chunks=[];let length=0;for await(const chunk of req){length+=chunk.length;if(length>4*1024*1024)throw Error('数据过大');chunks.push(chunk);}
   const body=JSON.parse(Buffer.concat(chunks).toString('utf8')),input=findCase(body.id);if(!input)throw Error('未知字形');
   const record={id:input.id,char:input.char,font:input.font,hash:input.hash,strokes:body.strokes,medians:body.medians,note:String(body.note||''),updated_at:new Date().toISOString()};
   validateManual(record,input);
   const dirManual=path.join(path.dirname(dir),'manual');fs.mkdirSync(dirManual,{recursive:true});
   const p=path.join(dirManual,input.char.codePointAt(0).toString(16)+'.json'),tmp=p+'.tmp';
   fs.writeFileSync(tmp,JSON.stringify(record,null,2));fs.renameSync(tmp,p);send(record);return;
  }
  if(req.method==='POST'&&url.pathname==='/api/edit'){
   if(new URL(req.headers.origin||'http://invalid').host!==req.headers.host){send({error:'请求来源无效'},403);return;}
   const chunks=[];let length=0;for await(const chunk of req){length+=chunk.length;if(length>1024*1024)throw Error('数据过大');chunks.push(chunk);}
   const body=JSON.parse(Buffer.concat(chunks).toString('utf8')),input=findCase(body.id);if(!input)throw Error('未知字形');
   validateBridges(body.bridges,endpoints.get(input.id).endpoints);let saved=body;
   if(body.action==='add_bridge'){
    const key=b=>b.map(p=>p.join(',')).sort().join('|'),old=read(input)?.bridges||endpoints.get(input.id).bridges,keys=new Set(old.map(key)),added=body.bridges.filter(b=>!keys.has(key(b)));
    if(added.length!==1||body.bridges.length!==old.length+1)throw Error('切分桥已变化，请重新加载后添加');
    const preserve_bridges=body.preserve_bridges||[];
    saved={...body,preserve_bridges:preserve_bridges.some(b=>key(b)===key(added[0]))?preserve_bridges:[...preserve_bridges,added[0]]};
   }
   if(body.action==='merge'){try{const merged=mergePieces(input,body.bridges,body.selected);saved={bridges:merged.bridges,preserve_bridges:body.preserve_bridges,cap_precision:body.cap_precision,cut_style:body.cut_style,auto_recovery:body.auto_recovery};}catch(e){if(e.code==='MERGE_UNAVAILABLE'){send({ok:false,code:e.code,error:e.message});return;}throw e;}}
   const result=state(input,{...saved,reference:read(input)?.reference||null});write(input,result);send(result);return;
  }
  const staticFiles={'/':['app-old/bridge-editor.html','text/html; charset=utf-8'],'/editor.js':['app-old/bridge-editor.js','text/javascript; charset=utf-8'],'/geometry.js':['scripts/technical-validation/geometry.js','text/javascript; charset=utf-8'],'/manual.html':['app-old/manual.html','text/html; charset=utf-8'],'/manual-editor.js':['app-old/manual-editor.js','text/javascript; charset=utf-8']};
  const target=staticFiles[url.pathname];if(req.method==='GET'&&target){try{const body=fs.readFileSync(path.join(root,target[0]));res.writeHead(200,{'Content-Type':target[1],'Cache-Control':'no-store'});res.end(body);}catch{send({error:'Not found'},404);}return;}
  send({error:'Not found'},404);
 }catch(e){send({error:e.message||'拆笔失败，请撤销上一步'},400);}
});
server.listen(port,'0.0.0.0',()=>{console.log(`修桥页面：http://localhost:${port}`);for(const values of Object.values(os.networkInterfaces()))for(const address of values||[])if(address.family==='IPv4'&&!address.internal)console.log(`iPad 同一网络：http://${address.address}:${port}`);});
