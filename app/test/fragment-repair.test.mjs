// 真实断笔的碎片（OpenSpec repair-disconnected-stroke-fragments）：15 个曾报碎片的字在当前深度路径下不再碎片、缺失／溢出 ≤3（用进程内栅格测量复核）；
// 负例：把一笔区域切成两段子路径（真实断开）仍被判碎片且不会被「删桥」假修好；细尖噪声岛（<20px）按既有面积口径不计碎片；
// repairFragmentedStrokes 只在碎片存在时动手，无解时保留原候选并给证据。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {spawn} from 'node:child_process';
import {extract} from '../lib/bridge-core.mjs';
import {createContext} from '../server/context.mjs';
import {generate} from '../lib/production-core.mjs';
import {rasterize, measure} from '../../scripts/technical-validation/raster-node.mjs';
import {repairFragmentedStrokes} from '../lib/bridges/fragment-repair.mjs';

const root = new URL('../../', import.meta.url).pathname;
const catalog = JSON.parse(fs.readFileSync(root + 'data/catalog.json', 'utf8'));
// 代表 墡 湫 加三个同批字（月旁 胚、口 噢、忄 憭）；全部 15 字逐一深度生成要 100 秒，放在专项验证里跑。
const FORMER = process.env.FRAGMENT_ALL ? '俙噢嚓咏墡憭憺胚脓脆潦湫穙缝腹' : '墡湫胚';
const build = (char, flags = {deep_recovery: true, semantic_recovery: true}) => generate({...JSON.parse(fs.readFileSync(root + 'data/font-inputs/' + char.codePointAt(0).toString(16) + '.json', 'utf8')), ...flags}, catalog.characters[char], catalog.models, null, null, null, null);
const measureGlyph = c => measure(c.glyph.strokes, rasterize([c.path], 1024), c.glyph.medians.map(m => m || []), 1024);

test('曾报碎片的字（墡 湫 为代表）：当前深度路径无碎片、无空笔、缺失／溢出 ≤3（墡 湫 为代表）', () => {
  for (const char of FORMER) {
    const c = build(char), m = measureGlyph(c);
    assert.ok(m.fragmented_strokes.length === 0 && m.empty_strokes.length === 0, `${char} fragmented ${JSON.stringify(m.fragmented_strokes)} empty ${JSON.stringify(m.empty_strokes)}`);
    assert.ok(m.missing_px <= 3 && m.overflow_px <= 3, `${char} missing ${m.missing_px} overflow ${m.overflow_px}`);
  }
});

test('负例：真实断开的笔仍被判碎片、删桥修不好；噪声岛不计碎片；无碎片时修复器不动手', () => {
  const c = build('十');
  const clean = measureGlyph(c);
  assert.equal(repairFragmentedStrokes({...JSON.parse(fs.readFileSync(root + 'data/font-inputs/5341.json', 'utf8'))}, c, clean), null);
  // 把第 1 笔（横）区域按 x 中点切成两段子路径：真实断开。
  const vertices = c.glyph.strokes[0].match(/-?\d+(?:\.\d+)?/g).map(Number);
  const xs = [];for (let i = 0; i < vertices.length; i += 2) xs.push(vertices[i]);
  const mid = (Math.min(...xs) + Math.max(...xs)) / 2, y0 = Math.min(...vertices.filter((_, i) => i % 2)), y1 = Math.max(...vertices.filter((_, i) => i % 2));
  const severed = [mid - 10, y0 + 20, mid + 10, y0 + 20, mid + 10, y1 - 20, mid - 10, y1 - 20].map(v => v.toFixed(1)).join(' ');
  const g = 6, mL = (mid - g).toFixed(1), mR = (mid + g).toFixed(1);
  const left = `M ${mL} ${y0.toFixed(1)} L ${Math.min(...xs).toFixed(1)} ${y0.toFixed(1)} L ${Math.min(...xs).toFixed(1)} ${y1.toFixed(1)} L ${mL} ${y1.toFixed(1)} L ${mL} ${y0.toFixed(1)} Z`;
  const right = `M ${mR} ${y0.toFixed(1)} L ${Math.max(...xs).toFixed(1)} ${y0.toFixed(1)} L ${Math.max(...xs).toFixed(1)} ${y1.toFixed(1)} L ${mR} ${y1.toFixed(1)} L ${mR} ${y0.toFixed(1)} Z`;
  const severedStrokes = [left + ' ' + right, ...c.glyph.strokes.slice(1)];
  const m = measure(severedStrokes, rasterize([c.path], 1024), c.glyph.medians.map(x => x || []), 1024);
  assert.deepEqual(m.fragmented_strokes, [1], '真实断开的横应判碎片（两个 ≥20px 分量）');
  const candidate = {...c, glyph: {...c.glyph, strokes: severedStrokes}};
  const fix = repairFragmentedStrokes({...JSON.parse(fs.readFileSync(root + 'data/font-inputs/5341.json', 'utf8'))}, candidate, m);
  assert.equal(fix.resolved, false, '不是切桥造成的断开，删桥修不好');
  assert.deepEqual(fix.fragmented, [1]); assert.ok(typeof fix.attempts === 'number');
  // 细尖噪声：在横旁边加一个 2×2 的小岛作为同一笔的另一子路径——面积 4 < 20px，按噪声口径不计碎片。
  const noisy = [`M ${(mid - 10).toFixed(1)} ${(y1 + 60).toFixed(1)} L ${(mid - 6).toFixed(1)} ${(y1 + 60).toFixed(1)} L ${(mid - 6).toFixed(1)} ${(y1 + 64).toFixed(1)} L ${(mid - 10).toFixed(1)} ${(y1 + 64).toFixed(1)} L ${(mid - 10).toFixed(1)} ${(y1 + 60).toFixed(1)} Z`, ...c.glyph.strokes.slice(1)];
  const mn = measure(noisy, rasterize([c.path], 1024), c.glyph.medians.map(x => x || []), 1024);
  assert.deepEqual(mn.fragmented_strokes, []);
  assert.equal(mn.strokes[0].small_components >= 1, true, '噪声岛计入 small_components');
});

test('𫄸 的历史切桥在生产检查入口恢复断笔，同一新版本等待页面复测', async () => {
  const draft = JSON.parse(fs.readFileSync(root+'app/test/fixtures/fragment-2b138.json'));
  const input = {...JSON.parse(fs.readFileSync(root+'data/font-inputs/2b138.json')), ...draft};
  const split = extract(input,draft.bridges);
  const glyph = {char:draft.char, strokes:draft.order.map(i=>split.strokes[i]),
    medians:draft.order.map(i=>draft.reversed[i]?[...split.medians[i]].reverse():split.medians[i])};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'songti-real-fragment-'));
  const probe=net.createServer();
  await new Promise(r=>probe.listen(0,'127.0.0.1',r));
  const port=probe.address().port;
  await new Promise(r=>probe.close(r));
  const base='http://127.0.0.1:'+port;
  for(const folder of ['auto','reviews','reviewed','bridges']) fs.mkdirSync(path.join(dir,folder));
  const child=spawn(process.execPath,['app/server/index.mjs'],{cwd:root,env:{...process.env,DATA_DIR:dir,PORT:String(port)}});
  const call=async(route, body)=>{
    const res=await fetch(base+'/api/'+route,{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await res.json(); assert.equal(res.status,200,data.error); return data;
  };
  try {
    await new Promise((resolve,reject)=>{child.stdout.once('data',resolve);child.once('error',reject);});
    const current=await call('generate',{char:draft.char});
    const c={...current,...input,...split,glyph,reasons:[],status:'awaiting_geometry'};
    const ctx=createContext(root,dir);
    c.revision=ctx.revisionFor(c);
    const before=measureGlyph(c);
    assert.deepEqual(before.fragmented_strokes,[7]);
    for(const route of ['measure','check']) {
      fs.writeFileSync(path.join(dir,'auto/2b138.json'),JSON.stringify(c));
      const fixed=await call(route,{char:c.char,revision:c.revision,metrics:before});
      assert.notEqual(fixed.revision,c.revision);
      assert.deepEqual(fixed.fragment_repair.before.fragmented_strokes,[7]);
      assert.deepEqual(fixed.geometry.fragmented_strokes,[]);
      assert.ok(fixed.geometry.missing_px<=3 && fixed.geometry.overflow_px<=3);
      assert.equal(fixed.glyph.strokes.length,17);
      assert.equal(fixed.status,'awaiting_geometry');
      const checked=await call('check',{char:c.char,revision:fixed.revision,metrics:measureGlyph(fixed)});
      assert.equal(checked.revision,fixed.revision);
      assert.equal(checked.measurement_source,'browser');
    }
  } finally {child.kill();fs.rmSync(dir,{recursive:true,force:true});}
});
