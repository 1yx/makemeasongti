// 分片驱动后的收尾：逐字回读 → 对仅差中线越界／少量合成差异的字执行审查页「抹平合成差异」同流程 → 再次回读并落盘逐字记录。
//   node scripts/production/post-drive.mjs --shard data/tmp/lr-shard-01-20261125.txt [--tag 20261125]
// 不改代码、不放宽门槛；抹平成功的字按页面行为保存像素修正草稿。
import path from 'node:path';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
const args=process.argv.slice(2);
const shard=args[args.indexOf('--shard')+1];
const tag=args.includes('--tag')?args[args.indexOf('--tag')+1]:new Date().toISOString().slice(0,10).replace(/-/g,'');
if(!shard)throw Error('用法：node scripts/production/post-drive.mjs --shard 字表.txt [--tag 标签]');
const name=path.basename(shard).replace(/\.\w+$/,'');
const run=(script,argv)=>{const r=spawnSync(process.execPath,[script,...argv],{cwd:root,encoding:'utf8',maxBuffer:1<<26});if(r.status!==0)throw Error(r.stderr||r.stdout);return r.stdout;};
const verifyPath=`scripts/production/verify-${name}-${tag}.json`;
run('scripts/production/verify-batch.mjs',['--chars',shard,'--out',verifyPath]);
let report=JSON.parse(fs.readFileSync(path.join(root,verifyPath),'utf8'));
const smoothable=report.rows.filter(r=>r.category==='hard_failure'&&r.after.blocking.length&&r.after.blocking.every(b=>['median_points_outside','composite_difference'].includes(b))).map(r=>r.char);
const smooth={attempted:smoothable,result:[]};
if(smoothable.length){
 const out=run('scripts/production/smooth-boundary.mjs',[smoothable.join('')]);
 smooth.result=out.trim().split('\n').filter(Boolean).map(l=>JSON.parse(l));
 run('scripts/production/verify-batch.mjs',['--chars',shard,'--out',verifyPath]);
 report=JSON.parse(fs.readFileSync(path.join(root,verifyPath),'utf8'));
}
report.smooth=smooth;
report.shard=shard;report.tag=tag;report.finished_at=new Date().toISOString();
fs.writeFileSync(path.join(root,verifyPath),JSON.stringify(report,null,1));
const cats=report.summary.categories;
console.log(`${name}：${JSON.stringify(cats)}；抹平 ${smooth.result.filter(r=>r.result==='repaired').length}/${smoothable.length}，自动验收 ${report.summary.new_accepted}；记录 ${verifyPath}`);
