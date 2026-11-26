// 解码修桥区当前显示的端点标签（角端点列表的 base-36 序号，0–9、A–Z、10…）与桥，供人工标记对照。
//   node scripts/candidate-inspection/decode-editor.mjs 字
import {codeOf, API} from './lib.mjs';

const [char] = process.argv.slice(2);
if (!char) throw Error('用法：node scripts/candidate-inspection/decode-editor.mjs 字');
const state = await (await fetch(`${API}/api/state?id=production-${codeOf(char)}`)).json();
if (!state.endpoints) throw Error(state.error ?? '无法读取修桥区状态');
const label = i => i.toString(36).toUpperCase();
const corners = state.endpoints.filter(e => e.corner);
const key = p => p.join(',');
const labelOf = p => { const i = corners.findIndex(e => e.point.join(',') === key(p)); return i >= 0 ? label(i) : `(非角端点 ${p.map(v => +v.toFixed(1)).join(',')})`; };
console.log(`${char} 修桥区状态：桥 ${state.bridges.length}，角端点 ${corners.length}，order ${JSON.stringify(state.order)} reversed ${JSON.stringify(state.reversed)}`);
console.log('当前桥（按标签）：');
for (const b of state.bridges) console.log(`  ${labelOf(b[0])}–${labelOf(b[1])}   ${b[0].map(v => +v.toFixed(1)).join(',')} → ${b[1].map(v => +v.toFixed(1)).join(',')}`);
console.log('角端点：', corners.map((e, i) => `${label(i)}=${e.point.map(v => +v.toFixed(0)).join(',')}`).join(' '));
