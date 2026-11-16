// Manual repair records: per-stroke contour replacement and hand-drawn medians.
// Binds to the exact native outline hash; production integration happens later
// (candidates from here are always human-reviewed, never auto-accepted).
import {tool} from '../../scripts/upstream-vector-validation/tool.mjs';

export function validateManual(record,input){
 if(!record||typeof record!=='object')throw Error('无效记录');
 if(record.char!==input.char)throw Error('字符不匹配');
 if(record.hash!==input.hash)throw Error('轮廓来源已变化，请重新载入后保存');
 const {strokes,medians}=record;
 if(!Array.isArray(strokes)||!strokes.length||!Array.isArray(medians)||strokes.length!==medians.length)throw Error('strokes 与 medians 数量须一致且非空');
 for(const [i,s] of strokes.entries()){
  if(typeof s!=='string'||!/^\s*M/.test(s))throw Error(`第 ${i+1} 笔轮廓必须以 M 开始`);
  try{
   const paths=tool.svg.convertSVGPathToPaths(s);
   if(!paths.length||paths.flat().some(c=>[c.start,c.end].some(p=>!Number.isFinite(p[0])||!Number.isFinite(p[1]))))throw new Error('empty');
  }catch{throw Error(`第 ${i+1} 笔轮廓无法解析为闭合路径（须显式回到起点）`);}
 }
 for(const [i,m] of medians.entries())
  if(!Array.isArray(m)||m.length<2||m.some(p=>!Array.isArray(p)||p.length!==2||p.some(v=>!Number.isFinite(v))))throw Error(`第 ${i+1} 笔中线至少需要两个有限坐标点`);
 if(typeof record.note!=='string'||record.note.length>500)throw Error('备注无效');
 return true;
}

export function manualGlyph(record){
 validateManual(record,{char:record.char,hash:record.hash});
 return {char:record.char,strokes:record.strokes.map(s=>s),medians:record.medians.map(m=>m.map(p=>[...p]))};
}
