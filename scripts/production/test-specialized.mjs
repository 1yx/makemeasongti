// 专项回归入口：按固定顺序运行模板、浏览器几何、播放和验收标定四组检查。
// 单组失败不中断后续组，最后汇总并以任一失败退出码退出。
//   node scripts/production/test-specialized.mjs            运行全部
//   node scripts/production/test-specialized.mjs geometry playback   只运行指定组
//   node scripts/production/test-specialized.mjs --list     列出各组入口与依赖
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
const node=process.execPath;
// 每组：runs 为按顺序执行的命令（同一组内逐条执行，互不阻断）；needs 列出运行前提。
const GROUPS=[
 {id:'templates',summary:'部件模板、双向迁移与生产模板审计',needs:['vendor/wenjin/ttf 与 hanzi-chai 快照（prepare.mjs 已建目录）','Playwright Chromium（measure-transfer 的浏览器迁移）','data/reviews、data/reviewed 中的人工确认来源'],
  runs:[['pnpm','run','test:templates']]},
 {id:'geometry',summary:'1024 栅格边缘修正：缺失／溢出、碎片（噪声岛不计）、空笔、中线越界；栅格门禁口径回归（82／34／166 冻结样本）',needs:['Playwright Chromium','data/auto 候选及 data/bridges 草稿、data/font-inputs 轮廓'],
  runs:[[node,'--test','app/test/raster-geometry-gates.test.mjs'],...'趴次玖默黻玫'].map(char=>[node,'scripts/production/check-boundary-repair.mjs',char])},
 {id:'playback',summary:'折角揭示时序与揭示单调性（礼、冯、列、次、龄）',needs:['Playwright Chromium','app/web/node_modules 中的 typescript','data/auto 候选'],
  runs:[[node,'scripts/production/check-stroke-reveal.mjs']]},
 {id:'acceptance',summary:'自动验收标定：27 个已确认版本放行、32 个退回版本拦下，含交叉归属回归',needs:['Playwright Chromium','Git 历史（d48c31b9 的退回产物）','data/auto、data/font-inputs、vendor/makemeahanzi-medians'],
  runs:[[node,'scripts/production/check-review-gates.mjs']]},
];

const args=process.argv.slice(2);
if(args.includes('--list')){
 for(const group of GROUPS){
  console.log(`${group.id}：${group.summary}`);
  for(const need of group.needs)console.log(`  依赖 ${need}`);
  for(const run of group.runs)console.log(`  运行 ${run.map((part,i)=>i===0&&part===node?'node':part).join(' ')}`);
 }
 process.exit(0);
}
const selected=args.length?args.filter(a=>!a.startsWith('--')):GROUPS.map(g=>g.id);
const unknown=selected.filter(id=>!GROUPS.some(g=>g.id===id));
if(unknown.length||args.some(a=>a.startsWith('--'))){console.error('未知参数或组名：'+[...args.filter(a=>a.startsWith('--')),...unknown].join(' '));process.exit(2);}

const results=[];
for(const group of GROUPS.filter(g=>selected.includes(g.id))){
 const started=Date.now();
 let failed=0;
 for(const run of group.runs){
  const r=spawnSync(run[0],run.slice(1),{cwd:root,stdio:'inherit'});
  if(r.status!==0)failed++;
 }
 results.push({id:group.id,runs:group.runs.length,failed,ms:Date.now()-started});
 console.log(`\n[ ${group.id} ] ${group.runs.length-failed}/${group.runs.length} 通过，${((Date.now()-started)/1000).toFixed(1)}s\n`);
}
console.log('专项回归汇总：');
for(const r of results)console.log(`  ${r.failed?'✖':'✔'} ${r.id.padEnd(10)} ${r.runs-r.failed}/${r.runs}`);
const total=results.reduce((n,r)=>n+r.failed,0);
console.log(total?`失败 ${total} 条，退出码 1`:'全部通过');
process.exit(total?1:0);
