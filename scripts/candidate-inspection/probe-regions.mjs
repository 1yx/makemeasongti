// 在候选上探测若干点的墨迹归属（哪些笔的区域包含它），用于核对交叉带、横外段等。
//   node scripts/candidate-inspection/probe-regions.mjs 字 候选.json x,y [x,y …]
//   node scripts/candidate-inspection/probe-regions.mjs 字 候选.json rect:x0,x1,y0,y1  （输出带中心／左右／上下五个探针）
import fs from 'node:fs';
import {read, regionOwners} from './lib.mjs';

const [char, file, ...probes] = process.argv.slice(2);
if (!char || !file || !probes.length) throw Error('用法：node scripts/candidate-inspection/probe-regions.mjs 字 候选.json x,y … | rect:x0,x1,y0,y1');
const candidate = JSON.parse(fs.readFileSync(file, 'utf8'));
for (const spec of probes) {
  const points = spec.startsWith('rect:') ? (() => { const [x0, x1, y0, y1] = spec.slice(5).split(',').map(Number); return {center: [(x0 + x1) / 2, (y0 + y1) / 2], left: [x0 - 14, (y0 + y1) / 2], right: [x1 + 14, (y0 + y1) / 2], above: [(x0 + x1) / 2, y1 + 14], below: [(x0 + x1) / 2, y0 - 14]}; })() : {point: spec.split(',').map(Number)};
  for (const [name, p] of Object.entries(points)) console.log(`${name} (${p.map(Math.round)}) ∈ ${regionOwners(candidate, p).join(' ') || '—'}`);
}
