import React, {useEffect, useMemo, useRef, useState} from 'react';
import {colors, esc, revealMask, medianPath} from '../shared';
import {locateStroke, playhead, strokeTimeline} from './timeline.mjs';

interface Props {
  candidate: any;
  onPlayed?: (completed: boolean) => void;
  disabled?: boolean;
  onAutoRepair?: () => void;
  onForceRegenerate?: () => void;
  title?: string;
  componentOnly?: boolean;
  // 从别的页面（笔名走势）指过来的一笔，一基：第一遍从这一笔起播，起点旁画一个带笔号的圆标；越界的调用方不传
  focusStroke?: number | null;
}

// 逐笔动画：运笔按中线弧长匀速循环播放（timeline.mjs：每笔时长＝弧长 × 0.4 ms，短笔下限 67 ms；
// 修桥区左画布仍按 600ms／笔），收尾停顿 900ms 展示完整字形与差异图层；每完成一轮回调 onPlayed(true)
// 作为人工验收的“完整播放”依据（替代原手动播放/勾选流程）。
export default function StrokePlayer({candidate, onPlayed, disabled, onAutoRepair, onForceRegenerate, title, componentOnly, focusStroke = null}: Props) {
  const [phase, setPhase] = useState(1);
  const [showDifference, setShowDifference] = useState(true);
  const [showMedians, setShowMedians] = useState(true);
  const [enlarge, setEnlarge] = useState(true);
  const [thicken, setThicken] = useState(false);
  const [difference, setDifference] = useState<{exact: string; enlarged: string} | null>(null);
  const start = useRef(0);
  const last = useRef(0);
  const frame = useRef(0);
  // 这一轮动画第一帧落在第几笔（指过来的那一笔起播时就是它），只给页面核对用
  const firstIndex = useRef<number | null>(null);
  const timeline = useMemo(() => strokeTimeline(candidate?.glyph?.medians), [candidate?.glyph?.medians]);

  useEffect(() => {
    start.current = performance.now();
    last.current = 0;
    firstIndex.current = null;
    onPlayed?.(false);
  }, [candidate?.revision]);

  useEffect(() => {
    if (!candidate?.glyph?.strokes?.length || !candidate.glyph.medians?.every(Boolean)) return;
    const loop = (now: number) => {
      const draw = timeline.total;
      const offset = focusStroke && timeline.starts[focusStroke - 1] != null ? timeline.starts[focusStroke - 1] : 0;
      const t = playhead(now - start.current, timeline, offset);
      const p = t < draw ? t / draw : 1;
      if (firstIndex.current == null) firstIndex.current = locateStroke(timeline, p * draw).index + 1;
      if (p < last.current) onPlayed?.(true);
      last.current = p;
      setPhase(p);
      frame.current = requestAnimationFrame(loop);
    };
    frame.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame.current);
  });

  useEffect(() => {
    if (!candidate || !showDifference || componentOnly) return;
    let cancelled = false;
    (async () => {
      const {rasterize} = await import('@scripts/technical-validation/geometry');
      const original = rasterize([candidate.path], 1024);
      const union = rasterize(candidate.glyph.strokes, 1024);
      const exact = document.createElement('canvas'), enlarged = document.createElement('canvas');
      exact.width = exact.height = enlarged.width = enlarged.height = 1024;
      const a = exact.getContext('2d')!, b = enlarged.getContext('2d')!;
      for (let i = 0; i < original.length; i++) {
        if (original[i] === union[i]) continue;
        const color = original[i] ? '#ff0080' : '#00aaff';
        const x = i % 1024, y = Math.floor(i / 1024);
        a.fillStyle = b.fillStyle = color;
        a.fillRect(x, y, 1, 1);
        b.fillRect(x - 2, y - 2, 5, 5);
      }
      if (!cancelled) setDifference({exact: exact.toDataURL(), enlarged: enlarged.toDataURL()});
    })();
    return () => {cancelled = true;};
  }, [candidate?.revision, showDifference, componentOnly]);

  const body = useMemo(() => {
    const c = candidate;
    if (!c?.glyph) return '';
    let out = `<path fill="#eee" d="${esc(c.path)}"/>`;
    const {index, progress} = locateStroke(timeline, phase * timeline.total);
    for (let i = 0; i < c.glyph.strokes.length; i++) {
      if (phase < 1 && i > index) continue;
      const m = c.glyph.medians[i];
      const p = i < index ? 1 : progress;
      const partial = phase < 1 && p < 1 && m?.length >= 2;
      out += partial ? `<defs>${revealMask(m, p)}</defs>` : '';
      out += `<path d="${esc(c.glyph.strokes[i])}" fill="${colors[i % colors.length]}" ${partial ? 'mask="url(#reveal)"' : ''}/>`;
    }
    if (thicken) {
      // 区域鼓包见证的可视化（OpenSpec median-bridge-witness）：每笔按自己的宽度画带（测站两侧边点连成的多边形），带外的墨保持原色；
      // 鼓包处带裁平到笔身的 1.3 倍，超出的那块涂红。没有带的笔（开关关闭、算不出中线）退回固定 80 宽的加粗中线。
      const flat = (a: number[]) => { const p: string[] = []; for (let i = 0; i + 1 < a.length; i += 2) p.push(`${a[i]},${a[i + 1]}`); return p.join(' '); };
      c.glyph.medians.forEach((median: number[][], i: number) => {
        if (!median?.length) return;
        const band = c.witness_bands?.[i];
        if (!band || band.outer.length < 6) { out+=`<g data-thick-median="true" pointer-events="none"><path d="${medianPath(median)}" fill="none" stroke="rgba(0,0,0,0.35)" stroke-width="80" stroke-linecap="butt" stroke-linejoin="miter"/></g>`; return; }
        const rev: number[] = []; for (let k = band.inner.length - 2; k >= 0; k -= 2) rev.push(band.inner[k], band.inner[k + 1]);
        out+=`<g data-thick-median="true" pointer-events="none"><polygon points="${flat(band.outer)} ${flat(rev)}" fill="rgba(0,0,0,0.35)" stroke="none"/>`;
        for (const hot of band.hot as number[][]) out+=`<polygon data-bulge="true" points="${flat(hot)}" fill="rgba(255,59,48,0.75)" stroke="#c00" stroke-width="3"/>`;
        out+=`</g>`;
      });
    }
    if(showMedians){
      out+='<defs><marker id="median-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 Z" fill="#111"/></marker></defs>';
      for(const median of c.glyph.medians){
        if(!median?.length)continue;
        out+=`<g data-median="true" pointer-events="none"><path d="${medianPath(median)}" fill="none" stroke="white" stroke-width="10"/><path d="${medianPath(median)}" fill="none" stroke="#111" stroke-width="4" marker-end="url(#median-arrow)"/><circle cx="${median[0][0]}" cy="${median[0][1]}" r="7" fill="#111"/></g>`;
      }
    }
    if (showDifference && difference) {
      out += `<image href="${enlarge ? difference.enlarged : difference.exact}" width="1024" height="1024" pointer-events="none" opacity="1"/>`;
    }
    // 指过来的那一笔：起点旁一个带笔号的圆标（屏幕坐标，不随 y 翻转；靠边时往里收）
    let badge = '';
    const focus = focusStroke ? c.glyph.medians?.[focusStroke - 1]?.[0] : null;
    if (focus) {
      const fx = Math.max(44, Math.min(980, focus[0] + 62)), fy = Math.max(44, Math.min(980, 900 - focus[1] - 62));
      badge = `<g data-focus-stroke="${focusStroke}" pointer-events="none"><circle cx="${fx}" cy="${fy}" r="36" fill="#fff" stroke="#c62828" stroke-width="6"/><text x="${fx}" y="${fy}" font-size="42" font-weight="700" text-anchor="middle" dominant-baseline="central" fill="#c62828">${focusStroke}</text></g>`;
    }
    return `<g transform="translate(0 900) scale(1 -1)">${out}</g>` + badge;
  }, [candidate, phase, timeline, showDifference, showMedians, enlarge, thicken, difference, focusStroke]);

  const mediansReady = candidate?.glyph?.medians?.length && candidate.glyph.medians.every(Boolean);
  const titleTag = title ? `<title>${esc(title)}</title>` : '';
  return <>
    <svg className="glyph" viewBox="0 0 1024 1024" aria-label="逐笔动画" data-focus-stroke={focusStroke ?? undefined} data-start-stroke={firstIndex.current ?? undefined}
         data-current-stroke={mediansReady && phase < 1 ? locateStroke(timeline, phase * timeline.total).index + 1 : undefined}
         dangerouslySetInnerHTML={{__html: (mediansReady ? body : (candidate ? `<g transform="translate(0 900) scale(1 -1)"><path fill="#eee" d="${esc(candidate.path || '')}"/></g>` : '')) + titleTag}}/>
    <label><input type="checkbox" checked={showMedians} onChange={e => setShowMedians(e.target.checked)}/>显示中线与方向</label>
    {!componentOnly && <>
    <label><input type="checkbox" checked={showDifference} onChange={e => setShowDifference(e.target.checked)}/>显示合成差异：粉红为缺失，青蓝为溢出</label>
    <label><input type="checkbox" checked={enlarge} onChange={e => setEnlarge(e.target.checked)}/>放大差异标记（5×5）</label>
    <label><input type="checkbox" checked={thicken} onChange={e => setThicken(e.target.checked)}/>显示宽度带（区域鼓包见证：带外的墨是中线解释不了的）</label>
    <button disabled={disabled || !candidate?.geometry || ['stale', 'failed'].includes(candidate.status)
      || candidate.raw?.length !== candidate.expected_count
      || !(candidate.geometry.missing_px || candidate.geometry.overflow_px || candidate.geometry.fragmented_strokes.length) || !candidate.bridges.length}
            onClick={onAutoRepair}>抹平合成差异</button>
    <button disabled={disabled || !candidate} onClick={onForceRegenerate} title="丢弃当前候选，用最新算法强制重新生成并检查">强制重新生成</button>
    </>}
  </>;
}
