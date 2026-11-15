import {tool,fixStrokes,upstream} from './tool.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
const here=path.dirname(fileURLToPath(import.meta.url));
const control=tool.stroke_extractor.getStrokes('M 100 100 L 800 100 L 800 200 L 100 200 L 100 100 Z',[]);
if(control.strokes.length!==1)throw Error('Vector extraction self-check failed');
const cases=JSON.parse(fs.readFileSync(path.join(here,'inputs.json'),'utf8')),results=[];
for(const input of cases){const started=performance.now();const row={font:input.font,char:input.char,expected_count:input.expected_count,review:'pending'};
 try{
  const {bridges,endpoints}=tool.stroke_extractor.getBridges(input.path);
  const extracted=tool.stroke_extractor.getStrokes(input.path,bridges);
  row.bridges=bridges;row.corner_count=endpoints.filter(e=>e.corner).length;row.log=extracted.log;row.raw=extracted.strokes;row.actual_count=row.raw.length;
  row.medians=[];row.median_errors=[];
  for(let i=0;i<row.raw.length;i++){try{row.medians.push(tool.median_util.findStrokeMedian(row.raw[i]));}catch(e){row.medians.push(null);row.median_errors.push({stroke:i+1,error:String(e.message||e)});}}
  row.corrected=fixStrokes(row.raw);
  row.status=row.actual_count!==row.expected_count?'count_mismatch':row.median_errors.length?'median_failed':row.log.some(l=>l.cls==='error')?'extraction_warning':'candidate';
 }catch(e){row.status='failed';row.error=String(e.stack||e);}
 row.elapsed_ms=performance.now()-started;results.push(row);console.log(input.font,input.char,row.status,row.actual_count,'/',row.expected_count,Math.round(row.elapsed_ms)+'ms');
}
const report={upstream_commit:execFileSync('git',['-C',upstream,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),size:1024,method:'Original vector bridge classifier, Hungarian matching, stroke extraction, raw-outline Voronoi medians, then original stroke caps; no user median input, no stroke ordering.',results};
fs.writeFileSync(path.join(here,'report.json'),JSON.stringify(report,null,2));
const colors=['#c0392b','#2980b9','#16804a','#884ea0','#b56500','#006b70','#bd3e79'];
const drawing=(row,raw=false)=>`<svg viewBox="0 0 1024 1024"><g transform="translate(0 900) scale(1 -1)">${(raw?row.raw:row.corrected||[]).map((d,i)=>`<path d="${d}" fill="${colors[i%colors.length]}"/>`).join('')}${row.medians?.filter(Boolean).map(m=>`<path d="${m.map((p,i)=>(i?'L':'M')+p.join(' ')).join('')}" fill="none" stroke="black" stroke-width="3"/>`).join('')||''}</g></svg>`;
fs.writeFileSync(path.join(here,'preview.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>原项目矢量拆笔</title><style>body{font:16px system-ui;max-width:1000px;margin:24px auto}svg{width:320px;height:320px;border:1px solid #ccc}.row{display:flex;gap:20px}</style><h1>原项目矢量拆笔</h1><p>左：原始拆分；右：原项目笔端补全。黑线为自动生成中线，颜色顺序不代表笔顺。</p>${results.map(r=>`<h2>${r.font} · ${r.char} · ${r.actual_count??'?'} / ${r.expected_count} 笔 · ${r.status}</h2><div class="row">${drawing(r,true)}${drawing(r)}</div>`).join('')}</html>`);
