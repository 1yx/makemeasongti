// Shared client helpers: fetch wrappers, labels, SVG rendering with the
// adaptive reveal corridor (short strokes must show their direction).

export const colors = ['#c0392b', '#2980b9', '#16804a', '#884ea0', '#b56500', '#006b70', '#bd3e79'];

export const labels: Record<string, string> = {
  stale: '需要重新生成', candidate_outdated: '来源或算法版本已变化', failed: '生成失败',
  generation_failed: '生成过程失败', not_generated: '尚未生成', awaiting_geometry: '待检查',
  machine_pass: '自动检查通过', needs_review: '需要修复', pending: '待人工审查',
  reviewed_pass: '人工验收通过', automatic_pass: '自动验收通过', skipped: '已跳过',
  crossing_misassigned: '横竖交叉错切，横画的一侧并入竖画',
  stroke_count_mismatch: '笔数不符', median_failed: '中线生成失败', extraction_error: '拆笔报告错误',
  stroke_playback_review: '逐笔播放待复核', direction_mismatch: '修桥区展示方向与中线相反', order_repaired: '名形不符，对位已对调，请复看', uncertain_stroke_correspondence: '笔画对应不确定', skeleton_layout_failed: '骨架定位暂不支持',
  component_contour_not_isolated: '部件与其他轮廓相连', large_anchor_displacement: '交叉位置偏移较大',
  composite_difference: '合成差异', empty_strokes: '空笔画', fragmented_strokes: '碎片笔画',
  median_points_outside: '中线采样点偏离',
  median_undercovered: '中线覆盖不足', region_bulge: '区域鼓包（中线解释不了的墨）',
  shoulder_sharp_fold: '撇竖接缝尖折', shoulder_insufficient: '撇竖接缝证据不足',
};

// 已登记逐笔先验的结论（服务端 stroke-prior.mjs 的逐笔结果里页面用得到的字段）。
export type PriorReview = {verdict?: string; index_sha256?: string; strokes?: {stroke: number; verdict: string;
  missing?: {from: number; to: number; to_stroke?: number | null} | null; foreign?: {stroke: number; ratio: number} | null; median?: {issue?: string | null} | null}[]};

// 先验的一句话说明：结论＋不符／可疑的笔号、缺段与去向（与服务端 describeStrokePrior 同口径）。
export function priorNote(prior?: PriorReview | null): string {
  if (!prior?.verdict) return '';
  const pct = (v: number) => Math.round(v * 100) + '%';
  const parts = (prior.strokes ?? []).filter(s => s.verdict === 'wrong' || s.verdict === 'suspect').map(s => {
    const bits: string[] = [];
    if (s.missing) bits.push(`缺段 ${pct(s.missing.from)}–${pct(s.missing.to)}${s.missing.to_stroke ? `→第 ${s.missing.to_stroke} 笔` : ''}`);
    if (s.foreign) bits.push(`多出第 ${s.foreign.stroke} 笔的 ${pct(s.foreign.ratio)}`);
    if (s.median?.issue) bits.push(s.median.issue);
    return `第 ${s.stroke} 笔${bits.join('，')}`;
  });
  const label = prior.verdict === 'fail' ? '不符' : prior.verdict === 'pass' ? '通过' : '证据不全';
  return `先验${label}${parts.length ? '：' + parts.join('；') : ''}`;
}

export async function api<T = any>(route: string, body?: any): Promise<T> {
  const response = await fetch(route, body === undefined ? undefined : {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  });
  const value = await response.json();
  if (!response.ok || (value as any)?.ok === false) throw Error((value as any)?.error || `请求失败（${response.status}）`);
  return value as T;
}

export const esc = (s: string) => String(s).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

/** 运笔揭示走廊宽度：随笔画长度自适应（下限 90、上限 280）。 */
export function corridorWidth(median: number[][] | null | undefined): number {
  if (!median || median.length < 2) return 280;
  let length = 0;
  for (let i = 1; i < median.length; i++) length += Math.hypot(median[i][0] - median[i - 1][0], median[i][1] - median[i - 1][1]);
  return Math.max(90, Math.min(280, length * 0.9));
}

interface RevealField {
  x: number; y: number; width: number; height: number;
  distance: Float32Array; length: number; frame: number; url: string;
}
const revealFields = new Map<string, RevealField>();
const revealCanvas = document.createElement('canvas');

/** 每个像素归属最近的中线位置，按该位置的弧长揭示，避免折后区域提前显露。 */
export function revealMask(median: number[][], progress: number, id = 'reveal') {
  const key = JSON.stringify(median);
  let field = revealFields.get(key);
  if (!field) {
    const radius = corridorWidth(median) / 2;
    const xs = median.map(point => point[0]), ys = median.map(point => 900-point[1]);
    const x = Math.max(0,Math.floor(Math.min(...xs)-radius));
    const y = Math.max(0,Math.floor(Math.min(...ys)-radius));
    const width = Math.max(1,Math.min(1024,Math.ceil(Math.max(...xs)+radius))-x);
    const height = Math.max(1,Math.min(1024,Math.ceil(Math.max(...ys)+radius))-y);
    let length = 0;
    const segments = median.slice(1).flatMap((end,i)=>{
      const start=median[i],dx=end[0]-start[0],dy=end[1]-start[1],size=Math.hypot(dx,dy);
      if(!size)return [];
      const segment={start,dx,dy,size,offset:length};
      length+=size;
      return [segment];
    });
    const distance = new Float32Array(width*height).fill(Infinity);
    for(let row=0;row<height;row++)for(let col=0;col<width;col++){
      const px=x+col+.5,py=900-y-row-.5;
      let nearest=radius*radius;
      for(const segment of segments){
        const {start,dx,dy,size,offset}=segment;
        const t=Math.max(0,Math.min(1,((px-start[0])*dx+(py-start[1])*dy)/(size*size)));
        const error=(px-start[0]-dx*t)**2+(py-start[1]-dy*t)**2;
        if(error<=nearest){nearest=error;distance[row*width+col]=offset+size*t;}
      }
    }
    field={x,y,width,height,distance,length,frame:-1,url:''};
    revealFields.set(key,field);
    if(revealFields.size>8)revealFields.delete(revealFields.keys().next().value!);
  } else {
    revealFields.delete(key);
    revealFields.set(key,field);
  }
  const frame=Math.round(Math.max(0,Math.min(1,progress))*96);
  if(frame!==field.frame){
    revealCanvas.width=field.width;revealCanvas.height=field.height;
    const context=revealCanvas.getContext('2d')!;
    const image=context.createImageData(field.width,field.height),limit=field.length*frame/96;
    for(let i=0;i<field.distance.length;i++){
      const offset=i*4;
      image.data[offset]=image.data[offset+1]=image.data[offset+2]=255;
      image.data[offset+3]=frame>0&&field.distance[i]<=limit?255:0;
    }
    context.putImageData(image,0,0);
    field.url=revealCanvas.toDataURL();
    field.frame=frame;
  }
  return `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="-124" width="1024" height="1024"><image href="${field.url}" x="${field.x}" y="${field.y-900}" width="${field.width}" height="${field.height}" transform="scale(1 -1)"/></mask>`;
}

/** 中线折线的 SVG path。 */
export const medianPath = (median: number[][]) => `M ${median.map(p => p.join(' ')).join(' L ')}`;

export const flipGroup = (body: string) => `<g transform="translate(0 900) scale(1 -1)">${body}</g>`;
