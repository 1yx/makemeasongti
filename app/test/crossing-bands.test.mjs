import test from 'node:test';
import {outlineMediansOn} from './helpers/medians.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {contains} from '../../scripts/stroke-junction-validation/lib.mjs';
import {cloudCost, resample, distance} from '../lib/bridges/shared.mjs';
import {trimSerifJog, recoveryMode} from '../lib/bridges/crossing-bands.mjs';

// 七个人工复核字（友 去 东 央 冉 甩 丫）的交叉带、端切与衬体切分（OpenSpec recover-crossing-bands-before-stroke-matching）。
// 在隔离 DATA_DIR 走默认生产入口：不带目标字草稿、落盘候选、同字模板与人工覆盖；只保留 却 的验收记录、产物与候选作为 去 的模板来源。
// 人工结果只在生成结束后对照：规范笔序、探测点归属（交叉带中心由横与穿过的笔画同时包含、四臂各归其笔）、有向中线。
const root = fileURLToPath(new URL('../../', import.meta.url));
const fixture = JSON.parse(fs.readFileSync(path.join(root, 'app/test/fixtures/crossing-bands/seven.json'), 'utf8'));
const chars = Object.keys(fixture);
const TEMPLATE_SOURCE = {char: '却', code: '5374'};

const freePort = () => new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject).listen(0, '127.0.0.1', () => { const port = probe.address().port; probe.close(() => resolve(port)); });
});

async function withIsolatedServer(use) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crossing-bands-'));
  for (const folder of ['auto', 'reviews', 'reviewed', 'bridges']) fs.mkdirSync(path.join(dir, folder));
  fs.copyFileSync(path.join(root, 'data/auto', TEMPLATE_SOURCE.code + '.json'), path.join(dir, 'auto', TEMPLATE_SOURCE.code + '.json'));
  fs.copyFileSync(path.join(root, 'data/reviews', TEMPLATE_SOURCE.code + '.json'), path.join(dir, 'reviews', TEMPLATE_SOURCE.code + '.json'));
  fs.copyFileSync(path.join(root, 'data/reviewed', TEMPLATE_SOURCE.char + '.json'), path.join(dir, 'reviewed', TEMPLATE_SOURCE.char + '.json'));
  const port = await freePort();
  const child = spawn(process.execPath, ['app/server/index.mjs'], {cwd: root, env: {...process.env, DATA_DIR: dir, PORT: String(port)}, stdio: ['ignore', 'pipe', 'pipe']});
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  const base = 'http://127.0.0.1:' + port;
  const up = async () => { for (let i = 0; i < 100; i++) { if (await fetch(base + '/geometry.js').then(r => r.ok).catch(() => false)) return true; await new Promise(r => setTimeout(r, 200)); } return false; };
  try {
    if (!(await up())) throw Error('隔离服务未启动：' + log.slice(-400));
    return await use({
      dir,
      generate: async char => {
        const res = await fetch(base + '/api/generate', {method: 'POST', headers: {'Content-Type': 'application/json', Origin: base}, body: JSON.stringify({char})});
        const value = await res.json();
        assert.equal(res.status, 200, JSON.stringify(value).slice(0, 300));
        return value;
      },
    });
  } finally {
    child.kill();
    await new Promise(r => setTimeout(r, 300));
    fs.rmSync(dir, {recursive: true, force: true});
  }
}

// 探测点落在哪些笔的区域里：返回「笔号+笔名」。
const ownersOf = (candidate, sequence, point) => candidate.raw
  .map((region, index) => ({region, stroke: candidate.order.indexOf(index)}))
  .filter(({region}) => contains(region, point))
  .map(({stroke}) => `${stroke + 1}${sequence[stroke]}`).sort();

// 逐笔对照人工基准：有向中线的云代价与首末点方向。
function compareMedians(candidate, expected) {
  return expected.medians.map((line, k) => {
    const actual = candidate.glyph.medians[k];
    if (!actual || actual.length < 2) return {stroke: k + 1, cost: Infinity, directed: false};
    const cost = cloudCost(resample(actual), resample(line));
    const a = actual[0], b = actual.at(-1), p = line[0], q = line.at(-1);
    return {stroke: k + 1, cost, directed: distance(a, p) + distance(b, q) < distance(a, q) + distance(b, p)};
  });
}

test('七字默认生成：笔数、探测点归属与有向中线对照人工基准（隔离 DATA_DIR，不带草稿与同字模板）', async () => {
  const report = {};
  await withIsolatedServer(async ({generate}) => {
    for (const char of chars) {
      const expected = fixture[char];
      const candidate = await generate(char);
      assert.notEqual(candidate.status, 'failed', `${char} 生成失败：${candidate.error}`);
      const failures = [];
      if (candidate.glyph.strokes.length !== expected.sequence.length || candidate.raw?.length !== expected.sequence.length) failures.push(`笔数 ${candidate.glyph.strokes.length}／区域数 ${candidate.raw?.length} ≠ ${expected.sequence.length}`);
      for (const probe of expected.probes) {
        const hits = candidate.raw && candidate.order ? ownersOf(candidate, expected.sequence, probe.point) : [];
        if (JSON.stringify(hits) !== JSON.stringify([...probe.owners].sort())) failures.push(`${probe.name}${probe.point} 应属 ${probe.owners} 实属 ${hits}`);
      }
      const medians = compareMedians(candidate, expected);
      for (const m of medians) if (!(m.cost <= 30) || !m.directed) failures.push(`第 ${m.stroke} 笔中线 ${m.directed ? '' : '反向 '}${m.cost === Infinity ? '缺失' : '云代价 ' + m.cost.toFixed(1)}`);
      report[char] = {revision: candidate.revision?.slice(0, 12), method: candidate.method, bridges: candidate.bridges?.length, count: candidate.glyph.strokes.length, failures, medians: medians.map(m => ({stroke: m.stroke, cost: +m.cost.toFixed(1), directed: m.directed}))};
    }
  });
  if (process.env.CROSSING_BANDS_REPORT) fs.writeFileSync(process.env.CROSSING_BANDS_REPORT, JSON.stringify(report, null, 1));
  const failed = Object.values(report).filter(r => r.failures.length);
  assert.deepEqual(failed.map(r => r.failures), [], failed.map((r, i) => `${Object.keys(report)[Object.values(report).indexOf(r)]}（${r.method}，${r.count} 笔，${r.bridges} 桥）逐项：\n  ${r.failures.join('\n  ')}`).join('\n'));
});

test('隔离目录里 去 的模板来源只有 却，且 去 的候选记录了该来源', async () => {
  await withIsolatedServer(async ({generate}) => {
    const candidate = await generate('去');
    const template = candidate.component_template;
    assert.ok(template, '去 应采用 却→去 模板');
    assert.equal(template.char, '却');
    assert.ok(JSON.stringify(candidate.component_templates ?? [template]).includes('却'));
  });
});

// 端切保护与错误原生斜切的撤销（却→去 模板曾把竖底平、撇颈换成一条斜切；东 的拐角切刀把撇折切成两段）。
const near=(p,q,tol=0.5)=>Math.hypot(p[0]-q[0],p[1]-q[1])<=tol;
const hasBridge=(bridges,c)=>bridges.some(b=>near(b[0],c[0])&&near(b[1],c[1])||near(b[0],c[1])&&near(b[1],c[0]));
const direction=(a,b)=>{const L=Math.hypot(b[0]-a[0],b[1]-a[1])||1;return [(b[0]-a[0])/L,(b[1]-a[1])/L];};
const degrees=(u,v)=>Math.acos(Math.max(-1,Math.min(1,u[0]*v[0]+u[1]*v[1])))*180/Math.PI;

test('去：却模板在场时竖底平与撇颈仍在、模板斜切不在；东：撇折拐角的原生切刀被撤销、两处交叉的连接桥在',async()=>{
 await withIsolatedServer(async ({generate})=>{
  const qu=await generate('去');
  assert.ok(hasBridge(qu.bridges,[[543.7,410.6],[474.1,410.6]]),'去 应保留竖底平 543.7,410.6→474.1,410.6');
  assert.ok(hasBridge(qu.bridges,[[459.8,380.9],[451.6,380.9]]),'去 应保留撇颈 459.8,380.9→451.6,380.9');
  assert.ok(!hasBridge(qu.bridges,[[451.6,380.9],[543.7,410.6]]),'模板的斜切 451.6,380.9→543.7,410.6 不得把竖和底横左段并在一起');
  assert.ok(!hasBridge(qu.bridges,[[459.8,380.9],[508.9,321.5]]),'撇里的小块面斜切不在');
  const dong=await generate('东');
  assert.ok(!hasBridge(dong.bridges,[[240.6,354.3],[246.8,384]]),'东 撇折拐角处的原生切刀应被撤销，撇折两段连成一笔');
  for(const c of [[[309.2,647.2],[382,647.2]],[[323.6,677.9],[396.3,677.9]],[[503.8,354.3],[571.4,354.3]],[[503.8,384],[571.4,384]]])assert.ok(hasBridge(dong.bridges,c),'东 两处交叉的连接桥 '+JSON.stringify(c));
 });
});

test('丫：撇止于竖顶、末段无回勾；衬体归竖；竖中线从笔身起笔；普通竖顶的起笔不被动',async()=>{
 await withIsolatedServer(async ({generate})=>{
  const ya=await generate('丫');
  const pie=ya.glyph.medians[1],shu=ya.glyph.medians[2];
  const [x0,y0]=pie.at(-2),[x1,y1]=pie.at(-1);
  assert.ok(x1<548&&y1>555&&y1<600,'撇末止于竖顶边（x<548，y 在 555–600），实为 '+pie.at(-1).map(Math.round));
  assert.ok(degrees(direction(pie.at(-3),pie.at(-2)),direction(pie.at(-2),pie.at(-1)))<=30,'撇末段不回勾：末两段夹角 '+degrees(direction(pie.at(-3),pie.at(-2)),direction(pie.at(-2),pie.at(-1))).toFixed(0));
  assert.ok(contains(ya.raw[ya.order[2]],[560,558])&&!contains(ya.raw[ya.order[1]],[560,558]),'竖顶右侧衬体归竖');
  // 中线按轮廓量后竖从中心线出墨迹处（笔身顶端的顶边）起笔，比追踪中线的修后起点再低 1–2 单位
  assert.ok(shu[0][1]<(outlineMediansOn()?580:575)&&Math.abs(shu[0][0]-509)<6,'竖从笔身起笔（起点在竖顶边以下、笔身中线上），实为 '+shu[0].map(Math.round));
  assert.ok(degrees(direction(shu[0],shu[1]),[0,-1])<=30,'竖首段沿笔身向下');
  // 单元：琟 的竖从肩部顶端起笔（首段只偏 7 单位）不得被当作绕行衬尖；丫 修前的竖中线（从衬尖折向笔身）应被修到笔身。
  const normal=[[531,658],[524,656],[512,633],[493,549],[494,-25],[493,-45],[467,-71]];
  recoveryMode.on=true;
  try{assert.deepEqual(trimSerifJog('竖',normal),normal);}finally{recoveryMode.on=false;}
  const hooked=[[575,567],[568,561],[525,555],[508,542],[509,-34],[501,-53],[481,-73]];
  recoveryMode.on=true;
  try{
   assert.deepEqual(trimSerifJog('竖',hooked),[[508,542],[509,-34],[501,-53],[481,-73]]);
   assert.deepEqual(trimSerifJog('撇',hooked),hooked,'撇捺不修');
  }finally{recoveryMode.on=false;}
 });
});
