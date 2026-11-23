// Read-only browser verification of B20261123, including retained approvals.
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import {launchBrowser,withStaticServer} from '../validation-browser.mjs';
import {hasMisassignedCrossing} from '../../app/lib/bridges/crossing-ownership.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const groups=[
 ['轮廓提取','斓牒辣释麟麹𬌗'],
 ['横竖交叉','拜斜毹氍牁罐虢釉韨黼'],
 ['局部迁移','朔断'],
 ['规范笔数','彟斓斠牂牒甄皴矜粼群肄肆臻艴蠲衃谿赜赭释雠静飧馘麒麟麹齁齉'],
 ['大额差异','彟斌斓斶朔氍牁瓻甗甥粼罐群耀臻艴虓蠲衃豨豫赖赜赭释雠馞馧魏鸵鹱麸麹齉'],
 ['边缘差异','懿棘毵牌牖甑皲繇缺罅翀融赣赧赪赫辉辞野靛飙飨馥鬷鹾黻齇'],
 ['待人工复看','懿朔毓毫牍瓶甄畅疆疑皱皲繇罅耀舐舔舛艳虓衄豌豫赣赪辉辟釉飘飙鼽鼾'],
];
const catalog=JSON.parse(fs.readFileSync(root+'data/catalog.json'));
const failures=new Set();
await withStaticServer(0,async origin=>{
 const browser=await launchBrowser();
 try{
  const page=await browser.newPage();
  await page.goto(origin+'/scripts/technical-validation/geometry.js');
  for(const char of new Set(groups.map(([,chars])=>chars).join(''))){
   const code=char.codePointAt(0).toString(16);
   const candidate=JSON.parse(fs.readFileSync(root+'data/auto/'+code+'.json'));
   const input=JSON.parse(fs.readFileSync(root+'data/font-inputs/'+code+'.json'));
   const entry=catalog.characters[char];
   const metrics=await page.evaluate(async ({path,glyph})=>{
    const {measure,rasterize}=await import('/scripts/technical-validation/geometry.js');
    return measure(glyph.strokes,rasterize([path],1024),glyph.medians,1024);
   },{path:input.path,glyph:candidate.glyph});
   const problems=[];
   const count=candidate.glyph.strokes.length;
   if(count!==entry.count||candidate.glyph.medians.length!==count)problems.push('笔数');
   if(candidate.log?.some(e=>e.cls==='error'))problems.push('提取');
   if(hasMisassignedCrossing(candidate.glyph,entry.sequence))problems.push('横竖归属');
   if(metrics.missing_px>3||metrics.overflow_px>3)problems.push('合成');
   if(metrics.empty_strokes.length||metrics.fragmented_strokes.length)problems.push('空笔或碎片');
   if(metrics.strokes.some(s=>s.median_points<2||s.median_points_outside))problems.push('中线');
   if(!candidate.geometry||['missing_px','overflow_px','ink_px','fragmented_strokes','empty_strokes']
       .some(k=>JSON.stringify(candidate.geometry[k])!==JSON.stringify(metrics[k])))problems.push('落盘几何');
   if(problems.length)failures.add(char);
   console.log(char,count+'/'+entry.count,metrics.missing_px+'/'+metrics.overflow_px,problems.join('、')||'通过');
  }
 }finally{await browser.close();}
});
for(const [name,chars] of groups){
 const letters=[...chars],bad=letters.filter(c=>failures.has(c));
 console.log(name,(letters.length-bad.length)+'/'+letters.length,bad.join(''));
}
if(failures.size)process.exitCode=1;
