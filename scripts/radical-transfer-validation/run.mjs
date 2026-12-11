import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {tool,fixStrokes} from '../upstream-vector-validation/tool.mjs';
import {outlineMedianForStroke} from '../../app/lib/bridges/outline-median.mjs';
// 中线按轮廓量的规则现量（与已验收产物同一套，模板各笔按笔名定走势）；OUTLINE_MEDIANS=off 或门禁不过的笔退回上游的笔画中线
const outlineMedians=process.env.OUTLINE_MEDIANS!=='off';

const here=new URL('./',import.meta.url),input=JSON.parse(fs.readFileSync(new URL('inputs.json',here)));
const parse=p=>tool.svg.convertSVGPathToPaths(p);
const polygon=p=>parse(p).flatMap(c=>tool.svg.getPolygonApproximation(c,12));
const points=p=>parse(p).flatMap(c=>c.flatMap(s=>[s.start,s.end,...(s.control?[s.control]:[])]));
const bbox=p=>{const ps=points(p);return [Math.min(...ps.map(p=>p[0])),Math.min(...ps.map(p=>p[1])),Math.max(...ps.map(p=>p[0])),Math.max(...ps.map(p=>p[1]))];};
const join=paths=>paths.map(p=>p.replace(/ Z$/,'')).join(' ')+' Z';
const transform=(a,b)=>[ (b[2]-b[0])/(a[2]-a[0]),(b[3]-b[1])/(a[3]-a[1]),b[0]-a[0]*(b[2]-b[0])/(a[2]-a[0]),b[1]-a[1]*(b[3]-b[1])/(a[3]-a[1]) ];
const map=(p,t)=>[p[0]*t[0]+t[2],p[1]*t[1]+t[3]];
const mapPath=(path,t)=>{let axis=0;return path.replace(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi,n=>{const d=axis++%2;return String(Number(n)*t[d]+t[d+2]);});};
const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
const cloudDistance=(a,b)=>{const one=(x,y)=>x.reduce((sum,p)=>sum+Math.min(...y.map(q=>dist(p,q))),0)/x.length;return (one(a,b)+one(b,a))/2;};
function assign(cost){let best={cost:Infinity};function visit(row,used,order,total){if(total>=best.cost)return;if(row===cost.length){best={cost:total,order};return;}for(let j=0;j<cost[row].length;j++)if(!used.has(j))visit(row+1,new Set([...used,j]),[...order,j],total+cost[row][j]);}visit(0,new Set(),[],0);return best;}

const sourceRow=input.targets.find(r=>r.char===input.source.char);
const defaultTemplate={source:input.source,native:input.source.native_contour_indices.map(i=>sourceRow.contours[i])};
export function transferBi(target,template=defaultTemplate){
 const {source,native}=template,body=native[3],bodyBounds=bbox(body);
 const sourcePoints=new Set(points(body).map(p=>p.join(',')));
 const bridges=source.bridges.filter(b=>b.every(p=>sourcePoints.has(p.join(','))));
 if(bridges.length!==4||source.strokes.length!==5)throw Error('Expected four verified crossing bridges and five 必 strokes');
 const anchors=[...new Map(bridges.flat().map(p=>[p.join(','),p])).values()];
 const row={char:target.char,font:target.font,review:'pending',flags:[]};
 if(!target.contours)return {...row,status:'missing_font'};
 try{
  const clouds=target.contours.map(polygon),bounds=target.contours.map(bbox),sourceCloud=polygon(body);
  const choices=target.contours.map((path,index)=>{
   const b=bounds[index];if(b[2]-b[0]<160||b[3]-b[1]<450)return null;
   const t=transform(bodyBounds,b),score=cloudDistance(sourceCloud.map(p=>map(p,t)),clouds[index]);return {index,t,score};
  }).filter(Boolean).sort((a,b)=>a.score-b.score);
  if(!choices.length)throw Error('No candidate body contour');
  const best=choices[0],t=best.t,bodyIndex=best.index;
  row.transform=t;row.body_match_distance=best.score;row.body_match_margin=choices.length>1?choices[1].score-best.score:null;
  row.direct={strokes:source.strokes.map(p=>mapPath(p,t)),medians:source.medians.map(m=>m.map(p=>map(p,t)))};
  const dotCandidates=target.contours.map((_,i)=>i).filter(i=>i!==bodyIndex&&bounds[i][2]-bounds[i][0]<300&&bounds[i][3]-bounds[i][1]<400);
  const dotCost=native.slice(0,3).map(p=>dotCandidates.map(i=>cloudDistance(polygon(p).map(q=>map(q,t)),clouds[i])));
  const dots=assign(dotCost);if(!dots.order)throw Error('Could not locate all three dots');
  const indices=[...dots.order.map(i=>dotCandidates[i]),bodyIndex],paths=indices.map(i=>target.contours[i]),outline=join(paths);
  row.contour_indices=indices;row.dot_match_distances=dots.order.map((j,i)=>dotCost[i][j]);
  if(Math.max(...row.dot_match_distances)>64){row.flags.push('component_contour_not_isolated');throw Error('A dot cannot be matched as an independent contour; inspect contact with the left component');}
  row.outline=outline;
  const candidates=tool.stroke_extractor.getBridges(target.contours[bodyIndex]).endpoints.filter(e=>e.corner).map(e=>e.point);
  const anchorCost=anchors.map(a=>candidates.map(p=>dist(map(a,t),p))),anchorAssignment=assign(anchorCost);
  if(!anchorAssignment.order)throw Error('No distinct concave endpoints for template bridges');
  row.anchor_distances=anchorAssignment.order.map((j,i)=>anchorCost[i][j]);
  if(Math.max(...row.anchor_distances)>64)row.flags.push('large_anchor_displacement');
  const mapped=new Map(anchors.map((p,i)=>[p.join(','),candidates[anchorAssignment.order[i]]]));
  row.bridges=bridges.map(b=>b.map(p=>mapped.get(p.join(','))));
  const extracted=tool.stroke_extractor.getStrokes(outline,row.bridges);row.log=extracted.log;row.actual_count=extracted.strokes.length;
  if(row.actual_count!==5||row.log.some(l=>l.cls==='error'))throw Error('Transferred bridges did not produce five clean candidates');
  const assignment=assign(source.strokes.map(p=>extracted.strokes.map(q=>cloudDistance(polygon(p).map(v=>map(v,t)),polygon(q)))));
  row.raw=assignment.order.map(i=>extracted.strokes[i]);row.strokes=fixStrokes(row.raw);
  row.medians=row.strokes.map((p,i)=>{
   const guide=source.medians[i].map(q=>map(q,t)),start=guide[0],end=guide.at(-1);
   const median=(outlineMedians&&source.features?outlineMedianForStroke(p,source.features[i],guide).line:null)??tool.median_util.findStrokeMedian(p);
   return dist(start,median[0])+dist(end,median.at(-1))<=dist(start,median.at(-1))+dist(end,median[0])?median:[...median].reverse();
  });
  row.status=row.flags.length?'needs_review':'candidate';
 }catch(e){row.status='needs_review';row.error=String(e.message||e);}
 return row;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
const source=input.source;
const results=input.targets.map(target=>transferBi(target));
for(const row of results)console.log(row.char,row.status,row.actual_count??'-',row.error||'');
fs.writeFileSync(new URL('results.json',here),JSON.stringify({size:1024,source_sha256:source.template_sha256,results},null,2));
// Only the five-stroke component is transferred; no claim about the rest of each character.
console.log(`${results.filter(r=>r.status==='candidate').length}/${results.length} five-stroke candidates; geometry checks still required`);
const payload={size:1024,source_sha256:source.template_sha256,targets:input.targets,results};
const geometry=fs.readFileSync(new URL('../technical-validation/geometry.js',here),'utf8').split('\nexport {')[0];
// geometry.js 对同目录模块的相对导入（pixel-patches.mjs）内联进本目录的 preview.html 后会指到 radical-transfer-validation/ 下（404），改指回 technical-validation/
const relocated=geometry.replace(/from \x27\.\//g, "from '../technical-validation/");
const script=fs.readFileSync(new URL('experiment.js',here),'utf8').split('\n').slice(1).join('\n');
const page=fs.readFileSync(new URL('index.html',here),'utf8').replace('<script type="module" src="experiment.js"></script>',`<script id="samples" type="application/json">${JSON.stringify(payload).replaceAll('</','<\\/')}</script><script type="module">${relocated}\n${script}</script>`);
fs.writeFileSync(new URL('preview.html',here),page);

}
