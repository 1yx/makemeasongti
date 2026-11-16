// 最终精化：所有模板跑完后执行，新模板应插在调用此函数之前。
import {extract} from '../bridge-core.mjs';

export function apply(input,bridges,entry,result,preserve_bridges){
 if(result.raw.length!==entry.count)return null;
 const isDiag=b=>Math.abs(b[0][0]-b[1][0])>10&&Math.abs(b[0][1]-b[1][1])>10;
 const diag=bridges.filter(isDiag);
 if(!diag.length)return null;
 const cleaned=bridges.filter(b=>!isDiag(b));
 try{
  const refined=extract({...input,preserve_bridges:[]},cleaned);
  if(refined.raw.length!==entry.count||refined.medians.some(m=>!m))return null;
  return {bridges:cleaned,preserve_bridges:refined.preserve_bridges,result:refined,removed:diag.length};
 }catch{return null;}
}
