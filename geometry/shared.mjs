// 共用几何工具：距离、包围盒、缩放、云距离、重采样、运笔方向规则。
export const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export const bounds=points=>[Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1]))];
export const fit=(points,from,to)=>points.map(p=>[0,1].map(d=>from[d+2]===from[d]?(to[d]+to[d+2])/2:to[d]+(p[d]-from[d])/(from[d+2]-from[d])*(to[d+2]-to[d])));
export const cloudCost=(a,b)=>{const one=(x,y)=>x.reduce((s,p)=>s+Math.min(...y.map(q=>distance(p,q))),0)/x.length;return (one(a,b)+one(b,a))/2;};
export function resample(points){
 const cumulative=[0];for(let i=1;i<points.length;i++)cumulative.push(cumulative.at(-1)+distance(points[i-1],points[i]));
 if(!cumulative.at(-1))return [points[0]];
 return Array.from({length:24},(_,i)=>{const d=cumulative.at(-1)*i/23;let j=1;while(j<cumulative.length-1&&cumulative[j]<d)j++;const span=cumulative[j]-cumulative[j-1],t=span?(d-cumulative[j-1])/span:0;return points[j].map((v,k)=>points[j-1][k]+(v-points[j-1][k])*t);});
}
export const strokeOrderRules=Object.freeze(['从上到下','从左到右','先横后竖','先撇后捺','先外后内','先里头后封口','先中间后两边','后写收尾点']);
export function defaultReversed(feature,median,guide){
 const a=median[0],b=median.at(-1);
 if(['横','提','平捺','平点'].includes(feature)&&a[0]!==b[0])return a[0]>b[0];
 if(feature==='平撇'&&a[0]!==b[0])return a[0]<b[0];
 if((feature.startsWith('竖')||['撇','捺','点'].includes(feature))&&a[1]!==b[1])return a[1]<b[1];
 if(!guide)return false;
 return distance(guide[0],a)+distance(guide.at(-1),b)>distance(guide[0],b)+distance(guide.at(-1),a);
}
export const bridgeKey=b=>b.map(p=>p.join(',')).sort().join('|');

// 方向标记核对（design D13：标记相对的是重新提取的追踪中线，所以能按当前的追踪中线重取）。笔名有方向规则的（横、竖、撇、捺、点、提……），
// 按 defaultReversed 取的标记就是规则的方向，存着的或带过来的标记与它不同就重取（人工在修桥页改过的方向若与规则相反，同样以规则为准，任务 7.3 ②）；
// 没有规则的折笔看参考中线：存着的标记画反了、按 defaultReversed 取的是对的才重取；没有参考中线就不判。
// order[槽位]＝区域；names[槽位]＝笔名；traced[区域]＝追踪中线；guide[槽位]＝参考中线（书写方向，没有就给 null）。返回 {reversed, fixed: 重取的笔号}
export const chordOf = m => m && m.length >= 2 ? [m.at(-1)[0] - m[0][0], m.at(-1)[1] - m[0][1]] : null;
export const sameDirection = (a, b) => { const p = chordOf(a), q = chordOf(b); return !!p && !!q && p[0] * q[0] + p[1] * q[1] > 0; };
export function reconcileReversed(order, reversed, names, traced, guide) {
  const out = [...reversed], fixed = [];
  order.forEach((region, slot) => {
    const line = traced?.[region], ref = guide?.[slot] ?? null;
    if (!chordOf(line)) return;
    const a = line[0], b = line.at(-1), name = names[slot], ruled = (['横', '提', '平捺', '平点'].includes(name) && a[0] !== b[0]) || (name === '平撇' && a[0] !== b[0]) || ((String(name).startsWith('竖') || ['撇', '捺', '点'].includes(name)) && a[1] !== b[1]);
    if (!ruled && !chordOf(ref)) return;
    const want = defaultReversed(name, line, ref);
    if (want === out[region]) return;
    if (ruled) { out[region] = want; fixed.push(slot + 1); return; }
    const show = flip => (flip ? [...line].reverse() : line);
    if (!sameDirection(show(out[region]), ref) && sameDirection(show(want), ref)) { out[region] = want; fixed.push(slot + 1); }
  });
  return {reversed: out, fixed};
}
