import fs from 'node:fs';
import path from 'node:path';
import sample from '../lib/transfer-sample.json' with {type: 'json'};

export function sampleChars(round){
 return (round==='1'?sample.slice(0,20):sample.slice(20)).map(([char])=>char);
}

export function createTransferSample(ctx,candidates){
 let selected;
 function records(){
  if(selected)return selected;
  const wanted=new Map(sample);
  const file=path.join(ctx.root,'scripts/production/left-right-candidates.jsonl');
  const rows=new Map();
  for(const line of fs.readFileSync(file,'utf8').trimEnd().split('\n')){
   const record=JSON.parse(line);
   if(wanted.get(record.char)!==record.source)continue;
   if(rows.has(record.char))throw Error('局部抽查候选重复：'+record.char);
   rows.set(record.char,{...record,revision:ctx.hash(line)});
  }
  if(rows.size!==sample.length)throw Error('局部抽查候选不完整，请检查首次迁移数据');
  for(const {supersedes,candidate} of ctx.read(path.join(ctx.root,'scripts/production/left-right-rechecks.json'))){
   const original=rows.get(candidate.char);
   if(original?.revision!==supersedes)continue;
   if(candidate.source!==original.source||candidate.slot!==original.slot||candidate.component!==original.component||
      candidate.outline_hash!==original.outline_hash)throw Error('复查候选来源不符：'+candidate.char);
   rows.set(candidate.char,{...candidate,revision:ctx.hash(JSON.stringify(candidate))});
  }
  selected=rows;
  return rows;
 }
 function reviewFile(char){return ctx.files(char,'component-reviews');}
 return {
  async list(round){
   return Promise.all(sampleChars(round).map(async char=>{
    const row=records().get(char),input=await candidates.inputFor(char);
    if(input.hash!==row.outline_hash)throw Error('候选与当前字体轮廓不一致：'+char);
    const saved=ctx.read(reviewFile(char));
    return {...row,componentName:ctx.catalog.models[row.component]?.name,path:input.path,review:saved?.revision===row.revision?saved:null};
   }));
  },
  save({char,revision,decision,note=''}){
   const row=records().get(char);
   if(!row||row.revision!==revision)throw Error('局部抽查候选已变化，请刷新');
   if(!['pass','needs_repair'].includes(decision)||typeof note!=='string'||note.length>2000)throw Error('局部抽查记录无效');
   const review={char,slot:row.slot,component:row.component,source:row.source,revision,decision,note:note.trim(),updated_at:new Date().toISOString()};
   const previous=ctx.read(reviewFile(char));
   if(previous&&previous.revision!==revision){
    ctx.write(path.join(ctx.dir,'component-reviews','history',char.codePointAt(0).toString(16),previous.revision+'.json'),previous);
   }
   ctx.write(reviewFile(char),review);
   return review;
  }
 };
}
