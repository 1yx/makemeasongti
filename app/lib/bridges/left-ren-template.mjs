import {foldedContourCuts} from './fold-contour-cuts.mjs';
import {extract, endpointsFor, validateBridges} from '../bridge-core.mjs';
import {tool} from '../../../scripts/upstream-vector-validation/tool.mjs';
import {bounds, distance, fit, bridgeKey, cloudCost} from './shared.mjs';
import {componentScope} from './component-scope.mjs';
import {regionScope, gridGroups} from './region-scope.mjs';
import {operandScopeByGuide, operandRegions, scopeIncomplete, GUIDE_MIN} from './operand-scope.mjs';
import {terminalCutsKept, recoveryMode} from './crossing-bands.mjs';
import {outlineMedianForStroke} from './outline-median.mjs';

// 模板中线对应只按轮廓量比较（OpenSpec template-correspondence-style-gap-allowance，名称是立题时的）：
// 模板各笔的中线由来源部件该笔的轮廓按轮廓量的规则现量（componentBridgeTemplate），不取来源产物里现存的；
// 迁移校验把目标各区域的中线按模板那一笔的笔名用同一套规则量出再比（applyToScope）。两边同一种画法，代价／歧义／端点三道门槛的数值不动、不加容差。

export function hasLeftRen(model) {
  const glyph = model?.glyph;
  return glyph?.operator === '⿰' && glyph.operandList?.[0] === '亻';
}

export function outerContour(input, slot) {
  if (!input.contours || input.contours.length < 2) return null;
  const contours = input.contours.flatMap(path => {
    const {endpoints} = endpointsFor({path});
    return endpoints.length ? [{path, endpoints, box: bounds(endpoints.map(e => e.point))}] : [];
  });
  const edge = slot === 0 ? 0 : 2;
  contours.sort((a, b) => slot === 0 ? a.box[edge] - b.box[edge] : b.box[edge] - a.box[edge]);
  const extreme = contours[0], opposite = slot === 0 ? 2 : 0;
  if (!extreme) return null;
  // The outermost contour can be a detached stroke protruding sideways.
  const span = box => box[3] - box[1];
  const first = contours.filter(({box}) => box[0] <= extreme.box[2] && box[2] >= extreme.box[0] &&
    (slot === 0 ? box[2] >= extreme.box[2] : box[0] <= extreme.box[0]) &&
    Math.abs(box[edge] - extreme.box[edge]) <= 32)
    .sort((a,b) => span(b.box) - span(a.box))[0];
  return first && contours.slice(1).some(c => slot === 0 ? c.box[opposite] > first.box[opposite] : c.box[opposite] < first.box[opposite])
    ? first : null;
}

function belongs(bridge, contour) {
  const keys = new Set(contour.endpoints.map(e => e.point.join(',')));
  return bridge.map(point => keys.has(point.join(',')));
}

function contourOwners(input) {
  return new Map((input.contours?.length ? input.contours : [input.path]).flatMap((path, index) =>
    endpointsFor({path}).endpoints.map(({point}) => [point.join(','), index])));
}

function transferContour(input, slot, notes = null) {
  if (slot !== null) {
    const scope = componentScope(input, outerContour(input, slot), outerContour(input, 1 - slot));
    if (!scope) {note(notes, 'scope', `槽位 ${slot} 的轮廓取不到范围`); return null;}
    return {...scope, endpoints: endpointsFor(scope.input).endpoints};
  }
  const {endpoints} = endpointsFor(input);
  if(!endpoints.length) note(notes, 'scope', '整字没有原生端点');
  return endpoints.length ? {input, endpoints, box: bounds(endpoints.map(e => e.point))} : null;
}

function splitComponent(contour, bridges, expectedCount) {
  const result = extract({...contour.input, cut_style: 'straight'}, bridges);
  return result.raw.length >= 1 && (expectedCount == null || result.raw.length === expectedCount) && result.medians.every(m => m?.length >= 2)
    && !result.log.some(entry => entry.cls === 'error') ? result : null;
}

const pathKey = path => tool.svg.convertSVGPathToPaths(path).flat()
  .map(s => JSON.stringify([s.start, s.control || null, s.end])).sort().join(';');

function regionIndices(local, whole) {
  const keys = whole.raw.map(pathKey);
  const indices = local.raw.map(path => keys.indexOf(pathKey(path)));
  return indices.every(i => i >= 0) && new Set(indices).size === indices.length ? indices : null;
}

export function componentBridgeTemplate(source, slot = 0, slots, includeContours = false) {
  function replay(contour) {
    if (!contour) return null;
    const seams = new Set(contour.seams?.map(bridgeKey));
    const bridges = source.bridges.filter(b => !seams.has(bridgeKey(b)) && belongs(b, contour).every(Boolean));
    const local = splitComponent(contour, bridges, slots?.length);
    const indices = local && regionIndices(local, source);
    if (!indices || slots?.some(i => !indices.includes(source.order[i]))) return null;
    return {contour, bridges, indices};
  }
  // 槽位是下标路径（嵌套操作数）时没有「最左／最右轮廓」的取法，直接走按区域取范围的兜底。
  let verified = Array.isArray(slot) ? null : replay(transferContour(source, slot));
  if (!verified && slot !== null && slots?.length) verified = replay(regionScope(source, new Set(slots.map(i => source.order[i]))));
  if (!verified && slot !== null && slots?.length) verified = replay(regionScope(source, new Set(slots.map(i => source.order[i])), true));
  if (!verified) return null;
  const {contour, bridges, indices} = verified;
  // 模板中线现量：不取来源产物里现存的中线，按轮廓量的规则从该笔的轮廓量——来源刷新之前模板就已是新画法，刷新之后与产物一致；
  // 按规则量不出（门禁不过）的笔才退回产物中线。names 记下各笔的笔名，迁移时给目标区域量中线要用。
  // 现量放到第一次用到 medians 时（列模板时一个目标会列出十几个来源，不能都量）：getter 不可枚举，sha 不含它——中线由来源轮廓与笔名决定，都已在 identity 里。
  const stored = [], strokes = [], names = [];
  source.order.forEach((region, k) => {
    if (!indices.includes(region)) return;
    stored.push(source.glyph.medians[k]); strokes.push(source.glyph.strokes[k]); names.push(source.sequence?.[k]?.[0] ?? null);
  });
  if (stored.length !== indices.length || stored.some(m => m?.length < 2 || !m)) return null;
  const owners = contourOwners(contour.input);
  const acrossContours = bridges.map(([a, b]) => owners.get(a.join(',')) !== owners.get(b.join(',')));
  const cornerKeys = new Set(contour.endpoints.filter(e=>e.corner).map(e=>e.point.join(',')));
  const cornerPairs = bridges.map(bridge => bridge.map(point => cornerKeys.has(point.join(','))));
  const hookCrossing=slots?.length===2&&source.sequence?.[slots[0]]?.[0]==='横折钩'&&source.sequence?.[slots[1]]?.[0]==='撇';
  const fallingTurns=slots?.flatMap((i,j)=>source.sequence?.[i]?.[0]==='横撇'?[j]:[])??[];
  const template = {box: contour.box, ...(fallingTurns.length && {fallingTurns}), ...(includeContours && {contours:contour.input.contours}), bridges, names, count: names.length, cornerPairs, ...(hookCrossing && {hookCrossing}), ...(acrossContours.some(Boolean) && {acrossContours})};
  let medians = null;
  Object.defineProperty(template, 'medians', {enumerable: false, configurable: true, get() {
    medians ??= strokes.map((stroke, k) => outlineMedianForStroke(stroke, names[k], stored[k]).line ?? stored[k]);
    return medians;
  }});
  return template;
}

export const leftRenTemplate = componentBridgeTemplate;

// 给模板加字段：medians 是不可枚举的现量 getter，对象展开会把它丢掉，这里原样带过去。
export function withMedians(template, props) {
  const out = {...template, ...props}, own = Object.getOwnPropertyDescriptor(template, 'medians');
  if (own) Object.defineProperty(out, 'medians', own);
  return out;
}

function mapGrid(bridges, points, scale, owners, pinned, acrossContours, tolerance = 0.06) {
  const corners = [...new Map(bridges.flat().map(point => [point.join(','), point])).values()];
  const edges = bridges.map(bridge => bridge.map(point => corners.findIndex(corner => corner.join(',') === point.join(','))));
  if (bridges.length !== 4 || corners.length !== 4 ||
      !corners.every((_, i) => edges.filter(edge => edge.includes(i)).length === 2)) return null;

  // 四桥井字格的每个角点最多搜索八个邻近端点，控制搜索量。
  const choices = corners.map(corner => (pinned.has(corner.join(',')) ? [pinned.get(corner.join(','))] : points)
    .map(point => ({point, cost: distance(corner, point)}))
    .filter(({cost}) => cost <= scale * tolerance).sort((a, b) => a.cost - b.cost).slice(0, 8));
  let best = Infinity, second = Infinity, mapping;
  const visit = (assigned, score) => {
    if (score >= second) return;
    const i = assigned.length;
    if (i === corners.length) {
      if (score < best) { second = best; best = score; mapping = assigned; }
      else second = score;
      return;
    }
    for (const {point, cost} of choices[i]) {
      if (assigned.includes(point)) continue;
      let nextScore = score + cost;
      for (const edge of edges.filter(edge => edge.includes(i))) {
        const j = edge.find(index => index !== i);
        if (j >= i) continue;
        const a = corners[i], b = corners[j], target = assigned[j];
        const crosses = owners?.get(point.join(',')) !== owners?.get(target.join(','));
        if (crosses !== acrossContours[edges.indexOf(edge)]) {nextScore = Infinity; break;}
        const vector = [a[0] - b[0], a[1] - b[1]];
        const delta = [point[0] - target[0], point[1] - target[1]];
        const length = Math.hypot(...vector), targetLength = Math.hypot(...delta);
        const dot = vector[0] * delta[0] + vector[1] * delta[1];
        if (targetLength < length / 4 || targetLength > length * 4 || dot < length * targetLength * 0.5) {
          nextScore = Infinity; break;
        }
        const error = distance(vector, delta);
        nextScore += error;
      }
      visit([...assigned, point], nextScore);
    }
  };
  visit([], 0);
  if (!mapping || second - best < scale * 0.005) throw Error('Uncertain grid corners');
  return edges.map(edge => edge.map(i => mapping[i]));
}

export function mapComponentGrids(input, projected) {
  const {endpoints} = endpointsFor(input);
  const points = [...new Map(endpoints.filter(e=>e.corner).map(e=>[e.point.join(','),e.point])).values()];
  const box = bounds(endpoints.map(e=>e.point));
  const scale = Math.hypot(box[2]-box[0],box[3]-box[1]);
  const owners = contourOwners(input);
  return [...gridGroups(projected)].flatMap(indices=>{
    try {
      return mapGrid(indices.map(i=>projected[i]),points,scale,owners,new Map(),indices.map(()=>false),0.11)??[];
    } catch {return [];}
  });
}

// A single vertical cut can leave the horizontal head of a hook attached to
// the falling stroke. Two parallel top/bottom edges on each side identify
// the four walls of the crossing in the target outline.
function completeHookCrossing(contour,mapped){
  if(mapped.length!==1)return mapped;
  const [bottom,top]=[...mapped[0]].sort((a,b)=>a[1]-b[1]);
  const height=top[1]-bottom[1];
  if(height<=0||Math.abs(top[0]-bottom[0])>height/2)return mapped;
  const rails=tool.svg.convertSVGPathToPaths(contour.input.path).flat()
    .filter(s=>!s.control&&Math.abs(s.start[1]-s.end[1])<1&&Math.abs(s.start[0]-s.end[0])>=height)
    .map(s=>[s.start,s.end].sort((a,b)=>a[0]-b[0]));
  function opposite(point){
    if(!rails.some(([left])=>distance(left,point)<1))return [];
    return rails.map(([,right])=>right).filter(p=>Math.abs(p[1]-point[1])<1&&
      point[0]-p[0]>=height/2&&point[0]-p[0]<=height*4);
  }
  const lows=opposite(bottom),highs=opposite(top);
  if(lows.length!==1||highs.length!==1||Math.abs(lows[0][0]-highs[0][0])>height/2)return mapped;
  return [...mapped,[highs[0],lows[0]],[bottom,lows[0]],[top,highs[0]]];
}

// Match cyclic runs of straight segments and Bézier curves. Font variants
// may subdivide a curve without changing the junction at either end.
function contourLandmarks(path){
  const [segments]=tool.svg.convertSVGPathToPaths(path);
  const kind=s=>s.control?'curve':s.start[0]===s.end[0]?'vertical':s.start[1]===s.end[1]?'horizontal':'oblique';
  return segments.flatMap((s,i)=>kind(s)===kind(segments[(i+segments.length-1)%segments.length])?[]:
    [{point:s.start,kind:kind(s)}]);
}

function correspondingCuts(template,contour,notes=null){
  if(!template.contours||template.contours.length!==contour.input.contours?.length){note(notes,'pair',`模板轮廓 ${template.contours?.length??0} 条、目标 ${contour.input.contours?.length??0} 条，对不上`);return null;}
  const target=contour.input.contours.map(contourLandmarks);
  const mapped=new Map(),used=new Set();
  const scale=distance(contour.box.slice(0,2),contour.box.slice(2));
  for(const [pathIndex,path] of template.contours.entries()){
    const source=contourLandmarks(path);
    if(!source.length){note(notes,'pair',`模板第 ${pathIndex+1} 条轮廓取不到角点`);return null;}
    const projected=fit(source.map(v=>v.point),template.box,contour.box);
    const options=[];
    for(const [index,vertices] of target.entries()){
      if(vertices.length!==source.length)continue;
      for(let offset=0;offset<vertices.length;offset++){
        const ordered=source.map((_,i)=>vertices[(offset+i)%vertices.length]);
        if(!source.every((v,i)=>v.kind===ordered[i].kind))continue;
        const errors=ordered.map((v,i)=>distance(v.point,projected[i]));
        if(Math.max(...errors)>scale*.19)continue;
        options.push({index,ordered,cost:errors.reduce((a,b)=>a+b,0)/errors.length});
      }
    }
    options.sort((a,b)=>a.cost-b.cost);
    if(!options.length){note(notes,'pair',`模板第 ${pathIndex+1} 条轮廓在目标里配不上（投影误差超过 ${(scale*.19).toFixed(0)}）`);return null;}
    if(used.has(options[0].index)||options[1]?.cost-options[0].cost<scale*.01){note(notes,'pair',`模板第 ${pathIndex+1} 条轮廓的配对有歧义`);return null;}
    used.add(options[0].index);
    source.forEach((v,i)=>mapped.set(v.point.join(','),options[0].ordered[i].point));
  }
  const cuts=template.bridges.map(b=>b.map(p=>mapped.get(p.join(','))));
  if(!cuts.every(b=>b.every(Boolean))){note(notes,'pair',`模板切刀 ${cuts.filter(b=>!b.every(Boolean)).length}/${cuts.length} 条的端点没有落到目标端点上`);return null;}
  return cuts;
}

// A narrowed contact may move much closer to its opposite endpoint in the
// target. Verify the independently recovered cuts against the source as a set.
function recoveredCuts(template,contour,bridges){
  const points=new Set(contour.endpoints.map(e=>e.point.join(',')));
  const local=bridges.filter(b=>b.every(p=>points.has(p.join(','))));
  if(!local.length||local.length!==template.bridges.length)return null;
  const native=new Set(endpointsFor(contour.input).bridges.map(bridgeKey));
  const limit=distance(contour.box.slice(0,2),contour.box.slice(2))*.055;
  const used=new Set(),mapping=new Map(),result=[];
  for(const bridge of template.bridges){
    const [a,b]=fit(bridge,template.box,contour.box);
    const options=local.flatMap(cut=>[cut,[cut[1],cut[0]]]).filter(([p,q])=>{
      const dot=(b[0]-a[0])*(q[0]-p[0])+(b[1]-a[1])*(q[1]-p[1]);
      return native.has(bridgeKey([p,q]))&&dot>.7*distance(a,b)*distance(p,q)&&
        Math.max(distance(a,p),distance(b,q))<=limit;
    });
    if(options.length!==1||used.has(bridgeKey(options[0])))return null;
    const cut=options[0];
    for(const [i,p] of bridge.entries()){
      const key=p.join(','),target=cut[i].join(',');
      if(mapping.has(key)&&mapping.get(key)!==target)return null;
      mapping.set(key,target);
    }
    used.add(bridgeKey(cut));result.push(cut);
  }
  return new Set(mapping.values()).size===mapping.size?result:null;
}

function matchesFallingTurn(line,guide){
  const turn=guide.reduce((best,p)=>p[0]>best[0]?p:best);
  const start=guide[0],head=turn[0]-start[0],drop=turn[1]-guide.at(-1)[1];
  if(head<=0||drop<=0)return false;
  // 目标横撇须到达与来源相同的横头右端（自身最右点靠近来源转折），再从转折向左下回落；
  // 回落幅度按来源自身的转折→收笔衡量（饣 的横撇只回退约 0.4 个横头），不套用绝对比例。
  const reach=line.reduce((best,p)=>p[0]>best[0]?p:best,line[0]);
  if(distance(reach,turn)>=head*.45)return false;
  return distance(start,line[0])<head*.45&&
    reach[0]-line.at(-1)[0]>(turn[0]-guide.at(-1)[0])*.6&&reach[1]-line.at(-1)[1]>drop*.6;
}

function applyToScope(input, bridges, template, result, contour, allowDetached = false, corresponding = null, notes = null, operand = null) {
  const fail = detail => {note(notes, 'apply', detail); return null;};
  try {
    if (!contour || !template) return fail('没有槽位范围或模板');
    const fitted = template.bridges.map(bridge => fit(bridge, template.box, contour.box));
    const {box, endpoints} = contour;
    const scale = Math.hypot(box[2] - box[0], box[3] - box[1]);
    // 仅处理独立且对位良好的轮廓；相连部件需要各自的修正流程。
    const uniquePoints = [...new Map(endpoints.map(e => [e.point.join(','), e.point])).values()];
    const cornerKeys = new Set(endpoints.filter(e=>e.corner).map(e=>e.point.join(',')));
    const owners = contour.input.contours?.length > 1 ? contourOwners(contour.input) : null;
    const gridBridges = new Map(), mappedPoints = new Map();
    // 切刀逐桥配对（OpenSpec complete-stroke-junction-cuts 5.2，TEMPLATE_PARTIAL=on 打开，默认关）：配不上的那一条保留目标此处原有的原生切刀
    // （中点在拟合切刀附近、方向一致），没有就少这一刀；配对率不足 PARTIAL_RATE 整体不采用。按包围盒缩放的模板切刀在 膨 的 彭 上离目标端点
    // 26–150 单位（容差 100）、槽位里又没有原生切刀可保留，验证目标没达到，所以默认不启用。
    const partial = !corresponding && process.env.TEMPLATE_PARTIAL === 'on' ? {paired: 0, total: template.bridges.length, substituted: [], dropped: [], grids: []} : null;
    for (const indices of corresponding ? [] : gridGroups(fitted)) {
      const group = indices.map(index => fitted[index]);
      let mapped;
      try {mapped = mapGrid(group, uniquePoints, scale, owners, mappedPoints, indices.map(index=>!!template.acrossContours?.[index]));}
      catch (error) {
        // 井字格整体配不上（角点偏移超过容差）时，部分模式下这四刀退到逐刀配对；非部分模式照旧抛出。
        if (!partial) throw error;
        partial.grids.push(indices);
        continue;
      }
      for (const [i, index] of indices.entries()) {
        gridBridges.set(index, mapped[i]);
        for (const [j, point] of group[i].entries()) {
          const key = point.join(','), target = mapped[i][j];
          mappedPoints.set(key, target);
        }
      }
    }
    let nativeCuts;
    const projectedCuts = corresponding ?? fitted.map(([start, end], index) => {
      if (gridBridges.has(index)) return gridBridges.get(index);
      const nearby = point => (mappedPoints.has(point.join(',')) ? [mappedPoints.get(point.join(','))] : uniquePoints)
        .map(candidate => ({point: candidate, distance: distance(candidate, point)}))
        .filter(entry => entry.distance <= scale * 0.1);
      const vector = [end[0] - start[0], end[1] - start[1]];
      const candidates = nearby(start).flatMap(a => nearby(end).flatMap(b => {
        if (a.point === b.point) return [];
        for (const [source, target] of mappedPoints) {
          if ((target === a.point && source !== start.join(',')) ||
              (target === b.point && source !== end.join(','))) return [];
        }
        if (!template.acrossContours?.[index] && template.cornerPairs?.[index]?.every(Boolean) &&
            (!cornerKeys.has(a.point.join(',')) || !cornerKeys.has(b.point.join(',')))) return [];
        const crossesContour = owners?.get(a.point.join(',')) !== owners?.get(b.point.join(','));
        if (crossesContour !== !!template.acrossContours?.[index]) return [];
        const delta = [b.point[0] - a.point[0], b.point[1] - a.point[1]];
        const length = Math.hypot(...vector), targetLength = Math.hypot(...delta);
        // At a near-touching serif the gap may grow by several multiples
        // in another glyph. Require an independently detected target bridge.
        if (vector[0] * delta[0] + vector[1] * delta[1] < length * targetLength * 0.5) return [];
        const scaledGap = targetLength < length / 4 || targetLength > length * 4;
        if (scaledGap) {
          if (length >= scale * .01 || targetLength >= scale * .04) return [];
          nativeCuts ??= new Set(endpointsFor(contour.input).bridges.map(bridgeKey));
          if (!nativeCuts.has(bridgeKey([a.point, b.point]))) return [];
        }
        return [{bridge: [a.point, b.point], scaledGap, score: a.distance + b.distance + distance(vector, delta)}];
      })).sort((a, b) => a.score - b.score);
      const ordinary = candidates.filter(pair => !pair.scaledGap);
      const pairs = ordinary.length ? ordinary : candidates;
      const alternative = pairs.find(pair => bridgeKey(pair.bridge) !== bridgeKey(pairs[0].bridge));
      // A tiny join in a source contour disappears when its two strokes
      // have separate outlines in the target. The exact local count and
      // the subsequent region/median match must still verify the split.
      if (allowDetached && !pairs.length && Math.hypot(...vector) < scale * .025 &&
          contour.input.contours.length > 1) return fail(`模板切刀 ${index} 在目标里找不到对应端点`);
      if (!pairs.length && partial) {
        const mid = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2], vector2 = [end[0] - start[0], end[1] - start[1]], length2 = Math.hypot(...vector2) || 1;
        const native = endpointsFor(contour.input).bridges.map(b => {
          const m = [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2], v = [b[1][0] - b[0][0], b[1][1] - b[0][1]], l = Math.hypot(...v) || 1;
          return {b, d: distance(m, mid), dot: (v[0] * vector2[0] + v[1] * vector2[1]) / (l * length2)};
        }).filter(x => x.d <= scale * 0.08 && x.dot >= 0.5).sort((a, b) => a.d - b.d)[0];
        if (native) {partial.substituted.push(index); return native.b;}
        partial.dropped.push(index);
        return null;
      }
      if (!pairs.length || alternative?.score - pairs[0].score < scale * 0.005)
        throw Error('Uncertain bridge endpoints');
      if (partial) partial.paired++;
      mappedPoints.set(start.join(','), pairs[0].bridge[0]);
      mappedPoints.set(end.join(','), pairs[0].bridge[1]);
      return pairs[0].bridge;
    }).filter(Boolean);
    let mapped=template.hookCrossing?completeHookCrossing(contour,projectedCuts):projectedCuts;
    validateBridges(mapped, endpoints);
    let local = splitComponent(contour, mapped, template.medians.length);
    if (!local && allowDetached) {
      const existing = new Set(mapped.map(bridgeKey));
      const candidates = endpointsFor(contour.input).bridges.filter(b=>distance(...b)<=8&&!existing.has(bridgeKey(b)));
      const verified = candidates.map(b=>({b,split:splitComponent(contour,[...mapped,b],template.medians.length)})).filter(v=>v.split);
      if(verified.length===1){mapped=[...mapped,verified[0].b];local=verified[0].split;}
    }
    if (!local) return fail(`按模板切刀重切部件得不到 ${template.medians.length} 个区域（切刀 ${mapped.length}/${template.bridges.length} 条映射上${(()=>{try{const r=extract({...contour.input,cut_style:'straight'},mapped);return `，得到 ${r.raw.length} 区`}catch{return '，提取抛错'}})()}）${partial ? `（配对 ${partial.paired}/${partial.total}，替 ${partial.substituted.length}，缺 ${partial.dropped.length}，井字退逐刀 ${partial.grids.length}， mapped ${mapped.length} 条→${local ? '' : (splitComponent(contour, mapped)?.raw.length ?? (()=>{try{return extract({...contour.input, cut_style: 'straight'}, mapped).raw.length}catch{return '抛错'}})())} 区）` : ''}`);
    if (partial && (partial.substituted.length || partial.dropped.length) && partial.paired / partial.total < PARTIAL_RATE)
      return fail(`切刀配对率 ${partial.paired}/${partial.total} 不足 ${PARTIAL_RATE}`);
    const seamKeys = new Set(contour.seams?.map(bridgeKey));
    const retained = bridges.filter(bridge => {
      if (seamKeys.has(bridgeKey(bridge))) return true;
      const [a, b] = belongs(bridge, contour);
      if (a !== b) throw Error('Connected component boundary');
      return !a;
    });
    const retainedKeys=new Set(retained.map(bridgeKey));
    const missingSeams=(contour.seams??[]).filter(b=>!retainedKeys.has(bridgeKey(b)));
    const combined = [...retained, ...missingSeams, ...mapped];
    const next = extract(input, combined);
    const errors = extraction => extraction.log.filter(entry => entry.cls === 'error').map(entry => entry.message);
    const previousErrors = errors(result);
    for (const error of errors(next)) {
      const index = previousErrors.indexOf(error);
      if (index < 0) return fail(`重切出现新的提取错误：${error}`);
      previousErrors.splice(index, 1);
    }
    if (next.medians.filter(m => !m).length > result.medians.filter(m => !m).length) return fail('重切后缺中线的笔变多');
    const oldKeys = new Set(bridges.map(bridgeKey));
    const unchanged = combined.length === bridges.length && combined.every(bridge => oldKeys.has(bridgeKey(bridge)));
    const final = unchanged ? result : next;
    const indices = regionIndices(local, final);
    if (!indices || indices.some(i => !final.medians[i])) return fail('部件区域在整字里找不到或没有中线');
    // 范围一致性校验（OpenSpec nested-operand-templates D7）：范围按引导线归属取时，重切后含该操作数 ≥6 个引导点的区域必须就是重切出的操作数区域。
    let inside = 0, total = 0;
    if (contour.byGuide && operand) {
      // 操作数的引导点至少八成落在重切出的区域里，落到外面的每个区域不足 GUIDE_MIN 个点（套错了对象时它的点整片落在外面）。
      const own = operandRegions(final, operand.guide, operand.strokes);
      total = [...own.values()].reduce((sum, n) => sum + n, 0); inside = indices.reduce((sum, i) => sum + (own.get(i) ?? 0), 0);
      const spilled = [...own].filter(([i, n]) => !indices.includes(i) && n >= GUIDE_MIN);
      if (spilled.length || inside < total * 0.8 || total === 0)
        return fail(`范围一致性：操作数引导点落在区域 [${[...own].map(([i, n]) => `${i + 1}:${n}`).join(' ')}]，重切出的操作数区域是 [${indices.map(i => i + 1)}]，落在里面 ${inside}/${total}`);
    }
    const guide = template.medians.map(median => fit(median, template.box, box));
    // 同画法比较：目标区域的中线按模板那一笔的笔名用同一套规则量出再比（横才画成直线、捺才不进脚，所以要按笔名）；
    // 追踪中线只作量中线时的方向提示和量不出时的兜底。门槛不动，不加容差。
    const measured = new Map();
    const regionMedian = (k, j) => {
      const region = indices[j], traced = final.medians[region];
      const line = outlineMedianForStroke(final.strokes[region], template.names?.[k] ?? null, traced).line;
      measured.set(k + ':' + j, !!line);
      return line ?? traced;
    };
    const costs = guide.map((median, k) => indices.map((_, j) => cloudCost(median, regionMedian(k, j))));
    const assign = matrix => [...new tool.Hungarian(matrix.map(row => row.map(cost => -cost))).x_match];
    const match = assign(costs);
    const score = assignment => assignment.reduce((sum, col, row) => sum + costs[row][col], 0);
    const best = score(match);
    if (best / match.length > scale * 0.075) return fail(`中线对应代价 ${(best / match.length).toFixed(1)} 超过 ${(scale * 0.075).toFixed(1)}`);
    for (const [row, col] of match.entries()) {
      const alternative = assign(costs.map((line, i) => line.map((cost, j) => i === row && j === col ? 1e6 : cost)));
      if (alternative[row] !== col && score(alternative) - best < scale * 0.02) return fail(`第 ${row + 1} 笔的中线对应有歧义`);
    }
    const order = match.map(i => indices[i]);
    // 端点检查与横撇的形用同画法量出的那条线（已按笔名定向，是书写方向）；量不出而退回追踪中线的笔仍按 reversed 翻
    const oriented = i => measured.get(i + ':' + indices.indexOf(order[i])) ? regionMedian(i, indices.indexOf(order[i])) : (reversed[i] ? [...final.medians[order[i]]].reverse() : final.medians[order[i]]);
    const reversed = order.map((region, slot) => {
      const median = final.medians[region], [a, b] = [median[0], median.at(-1)];
      const [start, end] = [guide[slot][0], guide[slot].at(-1)];
      return distance(start, a) + distance(end, b) > distance(start, b) + distance(end, a);
    });
    if(template.fallingTurns?.some(i=>{
      const line=oriented(i);
      return !matchesFallingTurn(line,guide[i]);
    }))return null;
    if (allowDetached) {
      // 迁移出的各笔首尾要落在引导线首尾附近（部件尺度的 15%）；超过多半是套错了对象
      const endLimit = scale * 0.15;
      const worst = order.reduce((worst, region, i) => {
        const line=oriented(i);
        return Math.max(worst, Math.max(distance(line[0],guide[i][0]),distance(line.at(-1),guide[i].at(-1))));
      }, 0);
      if (worst > endLimit) {note(notes, 'endpoint', `端点：迁移出的笔画首尾离引导线最远 ${worst.toFixed(1)}，超过 ${endLimit.toFixed(1)}（门槛 ${scale.toFixed(1)}×0.15）`); return null;}
    }
    // 有轮廓证据的端切（竖底平、横端一类）在替换后必须仍在或由等价边界替代：去 的 却模板曾把竖底平与撇颈换成一条斜切，竖带走了底横左段。
    const nextBridges = unchanged ? bridges : combined;
    if (recoveryMode.on && !terminalCutsKept(input, nextBridges)) return fail('替换后没有保住全部端切');
    // guide：模板各笔按本字部件包围盒贴附后的有向中线（部件模板同时携带切分桥与中线，调用方据此替换描迹中线）。
    return {bridges: nextBridges, result: final, unchanged, order, reversed, guide, cost: best / match.length, costRatio: best / match.length / scale, ...(contour.byGuide ? {regions: contour.regions, inside: inside / Math.max(total, 1)} : {}), protectedPoints: new Set(uniquePoints.map(p => p.join(','))),
      ...(partial && (partial.substituted.length || partial.dropped.length || partial.grids.length) ? {partial} : {})};
  } catch (error) { return fail(`异常：${error?.message ?? error}`); }
}

// 失败原因（OpenSpec complete-stroke-junction-cuts 5.1）：调用方传入数组时，匹配返回空的每个阶段记一条 {stage, detail}，
// 由 generate.mjs 写进候选 log；不改变匹配本身。
const note = (notes, stage, detail) => { if (notes) notes.push({stage, detail}); };
// 部分采用的最少配对率。
export const PARTIAL_RATE = 0.75;

export function applyComponentBridge(input, bridges, template, result, notes = null, layout = null, operand = null) {
  // The upstream extractor can reject an invalid subpath while probing a
  // possible boundary. A failed transfer leaves the caller's cuts intact.
  try {return matchComponent(input, bridges, template, result, notes, layout, operand);}
  catch (error) {note(notes, 'exception', error?.message ?? String(error)); return null;}
}

// 在按引导线归属取的范围上套模板：整字来源先按轮廓角点对应，否则按操作数包围盒配准映射切刀；带折笔的再试折角切刀与恢复切刀。
function applyGuided(input, bridges, template, result, scope, notes, operand) {
  const cuts = template.sourceSlot === null ? correspondingCuts(template, scope, notes) : null;
  const match = cuts && applyToScope(input, bridges, template, result, scope, false, cuts, notes, operand);
  if (match) return match;
  let direct = applyToScope(input, bridges, template, result, scope, false, null, notes, operand);
  // 按引导线取的范围来自未切开的整字轮廓：目标里两笔相连而来源里分开时，允许补一条 ≤8 的原生窄颈切刀凑够区域数。
  if (!direct && scope.byGuide) {
    const extra = [];
    const retried = applyToScope(input, bridges, template, result, scope, true, null, extra, operand);
    if (retried) return retried;
    if (process.env.XG_DEBUG) console.error(`[operand-scope] 允许补窄颈切刀重试：${extra.map(n => n.stage + '：' + n.detail).join('；')}`);
  }
  if (direct || !template.fallingTurns?.length) return direct;
  const folded = foldedContourCuts(template, scope);
  const verified = folded && applyToScope(input, bridges, template, result, scope, true, folded, notes, operand);
  if (verified) return {...verified, foldedContour: true};
  const recovered = recoveredCuts(template, scope, bridges);
  return recovered && applyToScope(input, bridges, template, result, scope, true, recovered, notes, operand);
}

function matchComponent(input, bridges, template, result, notes = null, layout = null, operand = null) {
  if (!template) return null;
  const slot = template.slot === undefined ? 0 : template.slot;
  // 嵌套模板（槽位是下标路径，OpenSpec nested-operand-templates）：范围只有「引导线归属」一种取法（D1），取不到不迁移。
  if (Array.isArray(slot)) {
    if (!operand?.strokes?.length) {note(notes, 'scope', `路径 ${slot.join('.')} 没有操作数的笔`); return null;}
    const scope = operandScopeByGuide({input, bridges, result, guide: operand.guide, strokes: operand.strokes}, notes);
    return scope ? applyGuided(input, bridges, template, result, scope, notes, operand) : null;
  }
  // 槽位范围只有左右结构的取法（最左／最右轮廓、按横坐标排区域）；⿰ 以外的目标上它们会静默取错对象
  // （森 ⿱ 的槽位 0 取到左下角的木），所以对非 ⿰ 目标不做桥迁移，只记原因（OpenSpec complete-stroke-junction-cuts 5.4）。
  // 整字模板（slot 为空）用整字范围，不受此限。
  if (slot !== null && layout?.operator && layout.operator !== '⿰' && process.env.TEMPLATE_LR_GATE !== 'off') {
    note(notes, 'scope', `⿰ 以外的目标（${layout.operator}）没有槽位 ${slot} 的范围取法，不迁移`);
    return null;
  }
  const match = matchOrdinary(input, bridges, template, result, notes, slot, operand);
  if (match) return match;
  // ⿰ 的原取法收不全时（OpenSpec nested-operand-templates D2：部件笔画伸得远，最右轮廓的框收不全，膨 的 彭），
  // 先试另一槽位的补集，再按引导线归属重取（D1）；原取法完整时一字不变。
  if (slot === null || !input.contours?.length || !operand?.strokes?.length || operand.rescue === false) return null;
  const ordinary = transferContour(input, slot);
  if (!ordinary || !scopeIncomplete(template, ordinary)) return null;
  const attempts = [];
  for (const [kind, scope] of [['complement', complementScope(input, slot)], ['guide', null]]) {
    const rescopeNotes = [];
    const found = scope ?? operandScopeByGuide({input, bridges, result, guide: operand.guide, strokes: operand.strokes}, rescopeNotes);
    const matched = found && applyGuided(input, bridges, template, result, found, rescopeNotes, operand);
    if (matched) return {...matched, rescope: kind};
    attempts.push(`${kind}：${rescopeNotes.map(n => n.stage + '：' + n.detail).join('；') || '取到范围但没通过'}`);
  }
  if (process.env.XG_DEBUG) console.error(`[template] 槽位 ${slot} 原取法范围不完整（凹角 ${ordinary.endpoints.filter(e => e.corner).length}、原生桥 ${endpointsFor(ordinary.input).bridges.length}），重取：${attempts.join('｜')}`);
  return null;
}

// ⿰ 另一槽位的补集：最右（或最左）的轮廓不是该部件的外轮廓时（部件自身是 ⿰／⿱），原取法会收不全；
// 另一槽位的取法完整时，不属于它的轮廓就都是这一槽位的。
function complementScope(input, slot) {
  const other = transferContour(input, 1 - slot);
  if (!other) return null;
  const others = new Set(other.input.contours);
  const contours = input.contours.filter(path => !others.has(path));
  if (!contours.length) return null;
  const scoped = {...input, contours, path: contours.map(path => path.replace(/\s+Z$/, '')).join(' ') + ' Z'};
  const {endpoints} = endpointsFor(scoped);
  return {input: scoped, endpoints, box: bounds(endpoints.map(e => e.point)), complement: true};
}

// ⿰ 原取法（最左／最右轮廓、按横坐标排区域、衬尖窄颈）下的匹配，与从前相同。
function matchOrdinary(input, bridges, template, result, notes, slot, operand) {
  const ordinary = transferContour(input, slot, notes);
  if(ordinary && (slot===null||template.sourceSlot===null)){
    const cuts=correspondingCuts(template,ordinary,notes);
    const match=cuts && applyToScope(input,bridges,template,result,ordinary,false,cuts,notes);
    if(match)return match;
  }
  const direct=applyToScope(input,bridges,template,result,ordinary,false,null,notes);
  if(!direct&&ordinary&&template.fallingTurns?.length){
    const folded=foldedContourCuts(template,ordinary);
    const verified=folded&&applyToScope(input,bridges,template,result,ordinary,true,folded,notes);
    if(verified)return {...verified,foldedContour:true};
    const cuts=recoveredCuts(template,ordinary,bridges);
    const match=cuts&&applyToScope(input,bridges,template,result,ordinary,true,cuts,notes);
    if(match)return match;
  }
  if (direct || slot === null || template.sourceSlot !== slot || !input.contours?.length) return direct;
  const scoped = matchSideRegions(input, bridges, template, result, slot, undefined, result, bridges, notes);
  if (scoped) return scoped;

  // Whole-glyph count repair can remove a native seam and join a dot to
  // its neighbour. Recover the scope from the unmodified outline, then
  // replay it against the current whole glyph, preserving external edits.
  const native=endpointsFor(input).bridges;
  const keys=new Set(bridges.map(bridgeKey));
  if(native.length!==bridges.length||native.some(b=>!keys.has(bridgeKey(b)))){
    const nativeResult=extract(input,native);
    const restored=matchSideRegions(input,bridges,template,result,slot,null,nativeResult,native,notes);
    if(restored)return restored;
  }

  // Two components can touch at the tip of a serif without a native cut.
  // Only split a narrow neck inside one raw region when replay identifies
  // that cut as the actual boundary between the matched and remaining ink.
  const nativePoints = new Map(endpointsFor(input).endpoints.map(e=>[e.point.join(','), e]));
  const existing = new Set(bridges.map(bridgeKey));
  const whole = bounds([...nativePoints.values()].map(e=>e.point));
  let resolved = null;
  for (const path of result.raw) {
    for (const segments of tool.svg.convertSVGPathToPaths(path)) {
      const vertices = segments.map(s=>s.start);
      for (let i=0;i<vertices.length;i++) for (let j=i+3;j<vertices.length;j++) {
        if (vertices.length-j+i<3) continue;
        const cut=[vertices[i],vertices[j]], [a,b]=cut;
        const x=(a[0]+b[0]-2*whole[0])/(2*(whole[2]-whole[0]));
        if (x<.25||x>.75||distance(a,b)>8||distance(a,b)===0||existing.has(bridgeKey(cut))) continue;
        const ends=cut.map(p=>nativePoints.get(p.join(',')));
        if (!ends.every(Boolean)||!ends.some(e=>e.corner)) continue;
        const trial=[...bridges,cut];
        let next;
        try {next=extract(input,trial);} catch {continue;}
        if(next.raw.length!==result.raw.length+1||next.log.some(e=>e.cls==='error')) continue;
        const matched=matchSideRegions(input,trial,template,next,slot,cut);
        if(!matched)continue;
        if(resolved){note(notes,'serif-neck','衬尖相接处有两处窄颈，有歧义');return null;}
        resolved={...matched, unchanged:false};
      }
    }
  }
  if (!resolved) note(notes, 'serif-neck', '衬尖相接处没有能分开两部件的窄颈');
  return resolved;
}

function matchSideRegions(input, bridges, template, result, slot, requiredSeam, scopeResult=result, scopeBridges=bridges, notes = null) {
  // Native regions include detached strokes and the two faces of an existing
  // inter-component seam. Try adjacent regions on the requested side, then
  // replay the source bridges against that outline and verify the whole glyph.
  const ranked = scopeResult.raw.map((path, index) => {
    const box = bounds(tool.svg.convertSVGPathToPaths(path).flat().map(s => s.start));
    return {index, center: (box[0] + box[2]) / 2};
  }).sort((a,b) => slot === 0 ? a.center-b.center : b.center-a.center);
  const count = template.medians.length;
  for (const delta of [0, 1, -1, 2, -2, 3]) {
    const n = count + delta;
    if (n < 1 || n >= ranked.length) continue;
    let scope;
    try {scope = regionScope({...input, raw: scopeResult.raw, bridges:scopeBridges}, new Set(ranked.slice(0,n).map(r=>r.index)));}
    catch {continue;} // A partial subset can form an invalid polygon.
    if (!scope || requiredSeam && !scope.seams.some(b=>bridgeKey(b)===bridgeKey(requiredSeam))) continue;
    const match = applyToScope(input, bridges, template, result, scope, true, null, notes);
    if (match) return match;
    const cuts=foldedContourCuts(template,scope);
    const verified=cuts&&applyToScope(input,bridges,template,result,scope,true,cuts,notes);
    if(verified)return {...verified,foldedContour:true};
  }
  note(notes, 'side-regions', `按模板笔数 ${count} 取相邻区域组合，没有能通过重切校验的`);
  return null;
}
