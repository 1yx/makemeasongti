import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {api} from '../shared';

// 中线画板（#/median-lab?char=元&stroke=4）：把一笔的轮廓放大到 2048×2048 的 SVG，预载按轮廓量（服务端 outline-median）算出的中线，
// 在上面点击加点、拖动改点、双击删点，文本框里的字形坐标 JSON 与画板实时双向同步，「保存」（⌘S）把中线写到 data/hand-medians/<字>.json 作为该笔的人工标准；
// 已保存过的笔再打开时预载保存的中线，可一键换回自动中线、可删除保存。自动中线没问题的笔点「看过，没问题」只留痕（同一份文件的 looked，不存点；OpenSpec folded-stroke-median-sampling）。
// 参考层：外缘（无衬线侧）、骨架、测站、现有产物中线、网格。只写人工标准与看过记录：不写候选、草稿或验收记录。字形坐标 x 向右、y 向上，屏幕 y = 900 − y。

interface Leg {len: number; line: {mu: number[]; d: number[]} | null; endDev: number | null; stations: {i: number; p: number[]; w: number; outer: number[]; inner: number[]}[] | null; center: number[][]}
interface Preview {
  char: string; stroke: number; feature: string; count: number; sequence: string[];
  version: string | null; gated: string | null;
  rings: number[][][]; straight: {ring: number; from: number; to: number; points: number[][]}[]; outer: number[][][]; viewBox: number[];
  old: number[][]; prefill: number[][]; notes: string[]; legs: Leg[]; skeleton: number[][];
  median_source: string | null; replaced: boolean;
  saved: {points: number[][]; saved_at: string} | null; savedStrokes: number[];
  looked: {at: string; sig: string | null} | null; lookedStrokes: number[];
}

const toScreen = (p: number[]): [number, number] => [p[0], 900 - p[1]];
const toGlyph = (q: {x: number; y: number}): [number, number] => [q.x, 900 - q.y];
const fmt = (p: number[]) => (+p[0]).toFixed(1) + ',' + (+p[1]).toFixed(1);
const lengthOf = (line: number[][]) => line.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - line[i][0], p[1] - line[i][1]), 0);
const parsePoints = (t: string): number[][] | null => {
  try {
    const v = JSON.parse(t);
    if (!Array.isArray(v) || v.some(p => !Array.isArray(p) || p.length !== 2 || !Number.isFinite(+p[0]) || !Number.isFinite(+p[1]))) return null;
    return v.map(p => [+p[0], +p[1]]);
  } catch { return null; }
};

export default function MedianLabPage({initialParams}: {initialParams: URLSearchParams}) {
  const charParam = initialParams.get('char') || '';
  const char = [...charParam][0] || '元';
  const stroke = Math.max(1, Number(initialParams.get('stroke')) || 1);
  const [data, setData] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [input, setInput] = useState(char);
  const [points, setPoints] = useState<number[][]>([]);
  const [text, setText] = useState('');
  const [textError, setTextError] = useState('');
  const [message, setMessage] = useState('加载…');
  const [show, setShow] = useState({outer: true, skeleton: false, stations: false, old: true, grid: false, straight: false});
  const [view, setView] = useState<number[] | null>(null);
  const [dragging, setDragging] = useState(-1);
  const [hover, setHover] = useState(-1);
  const boardRef = useRef<SVGSVGElement>(null);
  const [space, setSpace] = useState(false);
  const spaceRef = useRef(false);
  const pointsRef = useRef<number[][]>([]);
  const historyRef = useRef<number[][][]>([]);
  const suppressSync = useRef(false);
  const loadedKey = useRef('');
  pointsRef.current = points;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const d = await api<Preview>(`/api/median-preview?char=${encodeURIComponent(char)}&stroke=${stroke}`);
        if (cancelled) return;
        setData(d); setView(d.viewBox); setError('');
        setPoints((d.saved?.points ?? d.prefill).map(p => [...p])); historyRef.current = [];
        const auto = `${d.version ? `已预载按轮廓量（${d.version}）的中线` : '已预载产物中线'} ${d.prefill.length} 点，拖动修正即可${d.gated ? `；该笔未通过门禁（${d.gated}），产物里沿用追踪中线` : ''}`;
        setMessage(d.saved ? `已预载你 ${new Date(d.saved.saved_at).toLocaleString('zh-CN', {hour12: false})} 保存的中线 ${d.saved.points.length} 点（可用「自动中线」换回）` : d.looked ? `${auto}；已于 ${new Date(d.looked.at).toLocaleString('zh-CN', {hour12: false})} 看过` : auto);
      } catch (e: any) {
        if (!cancelled) { setError(e.message || String(e)); setMessage(''); }
      }
    })();
    return () => {cancelled = true;};
  }, [char, stroke]);

  // 画板 → 文本框（文本框自己改入时不同步回写）
  useEffect(() => {
    if (suppressSync.current) {suppressSync.current = false; return;}
    setText(points.length ? JSON.stringify(points.map(p => p.map(v => Math.round(v * 10) / 10))) : '');
    setTextError('');
  }, [points]);

  const base = data?.viewBox ?? [0, -124, 1024, 1024];
  const vb = view ?? base;
  const radius = Math.max(0.8, Math.min(3, 2.6 * vb[2] / 2048));
  const scale = vb[2] / 2048;

  const svgPoint = useCallback((evt: {clientX: number; clientY: number}) => {
    const board = boardRef.current; if (!board) return {x: 0, y: 0};
    const pt = board.createSVGPoint(); pt.x = evt.clientX; pt.y = evt.clientY;
    return pt.matrixTransform(board.getScreenCTM()!.inverse());
  }, []);
  const hitIndex = (evt: {pointerType?: string; clientX: number; clientY: number}) => {
    const q = svgPoint(evt), reach = 14 * scale * (evt.pointerType === 'touch' ? 1.6 : 1);
    let best = -1, bestD = reach;
    pointsRef.current.forEach((p, i) => { const d = Math.hypot(p[0] - q.x, 900 - p[1] - q.y); if (d < bestD) {bestD = d; best = i;} });
    return best;
  };
  const push = () => { historyRef.current.push(JSON.parse(JSON.stringify(pointsRef.current))); if (historyRef.current.length > 200) historyRef.current.shift(); };
  const undo = () => { const h = historyRef.current; if (h.length) setPoints(h.pop()!); else setPoints([]); };
  const zoomAt = (clientX: number, clientY: number, factor: number) => {
    const board = boardRef.current; if (!board) return;
    const pt = board.createSVGPoint(); pt.x = clientX; pt.y = clientY;
    const q = pt.matrixTransform(board.getScreenCTM()!.inverse());
    const w = Math.max(40, Math.min(4000, vb[2] * factor)), h = w * vb[3] / vb[2];
    setView([q.x - (q.x - vb[0]) * w / vb[2], q.y - (q.y - vb[1]) * h / vb[3], w, h]);
  };
  // 换笔会重新预载，画板上没保存的改动会丢（用户 2026-12-13：邢 5 改过没存上，存下去的是自动中线）：先问一句
  const open = (c: string, k: number) => {
    if (unsavedRef.current && !window.confirm('画板上的点改过了还没保存，换一笔会丢掉。确定换？')) return;
    location.hash = `#/median-lab?char=${encodeURIComponent(c)}&stroke=${k}`;
  };

  const panRef = useRef<{x: number; y: number; view: number[]} | null>(null);
  const pinchRef = useRef<{d: number} | null>(null);
  const touchesRef = useRef(new Map<number, [number, number]>());
  const onDown = (evt: React.PointerEvent) => {
    (evt.currentTarget as Element).setPointerCapture(evt.pointerId);
    if (evt.pointerType === 'touch') {
      touchesRef.current.set(evt.pointerId, [evt.clientX, evt.clientY]);
      if (touchesRef.current.size === 2) { const [a, b] = [...touchesRef.current.values()]; pinchRef.current = {d: Math.hypot(a[0] - b[0], a[1] - b[1])}; setDragging(-1); return; }
    }
    if (evt.button === 1 || spaceRef.current) { panRef.current = {x: evt.clientX, y: evt.clientY, view: vb}; return; }
    const idx = hitIndex(evt);
    if (idx >= 0) setDragging(idx);
    else { push(); const q = svgPoint(evt); setPoints([...pointsRef.current, toGlyph(q)]); setDragging(pointsRef.current.length); }
  };
  const onMove = (evt: React.PointerEvent) => {
    if (evt.pointerType === 'touch' && touchesRef.current.has(evt.pointerId)) {
      touchesRef.current.set(evt.pointerId, [evt.clientX, evt.clientY]);
      if (pinchRef.current && touchesRef.current.size === 2) {
        const [a, b] = [...touchesRef.current.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (d > 0) { zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, pinchRef.current.d / d); pinchRef.current.d = d; }
      }
      return;
    }
    if (panRef.current) {
      const board = boardRef.current!, v = panRef.current.view, box = board.getBoundingClientRect();
      const dx = (evt.clientX - panRef.current.x) * v[2] / box.width, dy = (evt.clientY - panRef.current.y) * v[3] / box.height;
      setView([v[0] - dx, v[1] - dy, v[2], v[3]]); return;
    }
    if (dragging >= 0) { const q = svgPoint(evt); const next = pointsRef.current.map((p, i) => i === dragging ? toGlyph(q) : p); setPoints(next); return; }
    setHover(hitIndex(evt));
  };
  const onUp = (evt: React.PointerEvent) => {
    touchesRef.current.delete(evt.pointerId); if (touchesRef.current.size < 2) pinchRef.current = null;
    panRef.current = null;
    setDragging(-1);
  };

  useEffect(() => {
    const down = (evt: KeyboardEvent) => {
      const tag = (evt.target as HTMLElement)?.tagName;
      if ((evt.metaKey || evt.ctrlKey) && evt.key === 's') { evt.preventDefault(); saveRef.current(); return; }
      if (tag === 'TEXTAREA' || tag === 'INPUT') return;
      if (evt.code === 'Space' && !spaceRef.current) { spaceRef.current = true; setSpace(true); evt.preventDefault(); }
      if ((evt.metaKey || evt.ctrlKey) && evt.key === 'z') { evt.preventDefault(); undo(); }
      if ((evt.key === 'Backspace' || evt.key === 'Delete') && pointsRef.current.length) { push(); setPoints(pointsRef.current.slice(0, -1)); }
    };
    const up = (evt: KeyboardEvent) => { if (evt.code === 'Space') { spaceRef.current = false; setSpace(false); } };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, []);

  const onText = (value: string) => {
    setText(value);
    if (!value.trim()) { suppressSync.current = true; setPoints([]); setTextError(''); return; }
    const parsed = parsePoints(value);
    if (parsed) { suppressSync.current = true; setPoints(parsed); setTextError(''); }
    else setTextError('不是 [[x,y],…] 形式的 JSON，改好后画板会跟着更新');
  };
  // 保存到 data/hand-medians/<字>.json（服务端校验字、笔号、坐标）；文本框里的 JSON 不合法时画板上的点还是旧的，先不让保存
  const save = async () => {
    if (textError) { setMessage('文本框里的 JSON 有误，改好后画板会跟着更新，再保存'); return; }
    if (pointsRef.current.length < 2) { setMessage('至少要两个点才能保存'); return; }
    const savedPoints = pointsRef.current.map(p => p.map(v => Math.round(v * 10) / 10));
    try {
      // writeback：服务端把这一笔写回候选与草稿的结果（app/server/hand-median-writeback.mjs）；写回失败时带 reason
      const r = await api<{file: string; count: number; replaced: boolean; total: number; writeback?: {applied: boolean; reason?: string; accepted?: boolean; nudged?: number[]; nudgeLimit?: number}}>('/api/median-save', {char, stroke, points: savedPoints});
      setData(d => d ? {...d, saved: {points: savedPoints, saved_at: new Date().toISOString()}, savedStrokes: [...new Set([...d.savedStrokes, stroke])].sort((a, b) => a - b)} : d);
      const wb = r.writeback;
      // 存下来的点与预载的自动中线逐点相同时说一声：改过没生效（文本框 JSON 有误、换了笔又换回来）存下去的就是这条
      const sameAsAuto = !!data && JSON.stringify(savedPoints) === JSON.stringify(data.prefill.map(p => p.map(v => Math.round(v * 10) / 10)));
      setMessage(`已保存到 ${r.file}：第 ${stroke} 笔 ${r.count} 点${r.replaced ? '（覆盖了之前的保存）' : ''}${sameAsAuto ? '（与自动中线逐点相同）' : ''}，这个字共 ${r.total} 笔有保存`
        + (wb?.applied ? `；已写回候选并钉住，审查页打开时跟进${wb.accepted ? '（产物与验收记录同步）' : '（重量几何检查）'}${wb.nudged?.length ? `；第 ${wb.nudged.join('、')} 个点在轮廓边上，收进了 ${wb.nudgeLimit ?? 2} 个单位以内` : ''}` : wb?.reason ? `；没有写回候选：${wb.reason}` : ''));
    } catch (e: any) { setMessage(`保存失败：${e.message || e}`); }
  };
  const saveRef = useRef(save); saveRef.current = save;
  const unsave = async () => {
    if (!data?.saved || !confirm(`删除已保存的 ${char} 第 ${stroke} 笔中线？`)) return;
    try {
      const r = await api<{writeback?: {applied: boolean}} | null>('/api/median-save', {char, stroke, remove: true});
      setData(d => d ? {...d, saved: null, savedStrokes: d.savedStrokes.filter(k => k !== stroke)} : d);
      setMessage(`已删除 ${char} 第 ${stroke} 笔的保存${r?.writeback?.applied ? '，草稿里的钉住随之撤掉（这一笔下次重新生成或刷新时按规则重量）' : ''}`);
    } catch (e: any) { setMessage(`删除失败：${e.message || e}`); }
  };
  // 看过，没问题：不动点，只记这一笔（服务端写 looked，带上预载中线的走势签名）；画板上的点改过时先不给记，看过说的是预载的自动中线
  const dirty = useMemo(() => !data || JSON.stringify(points.map(p => p.map(v => Math.round(v * 10) / 10))) !== JSON.stringify(data.prefill), [points, data]);
  // 没保存的改动：画板上的点既不是预载的自动中线、也不是上次保存的那条。刷新、关页签之前拦一下
  const unsaved = useMemo(() => dirty && JSON.stringify(points.map(p => p.map(v => Math.round(v * 10) / 10))) !== JSON.stringify(data?.saved?.points ?? null), [dirty, points, data]);
  const unsavedRef = useRef(unsaved); unsavedRef.current = unsaved;
  useEffect(() => {
    const guard = (evt: BeforeUnloadEvent) => { if (!unsavedRef.current) return; evt.preventDefault(); evt.returnValue = ''; };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, []);
  const look = async () => {
    try {
      const r = await api<{file: string; sig: string | null; at?: string}>('/api/median-looked', {char, stroke});
      const at = new Date().toISOString();
      setData(d => d ? {...d, looked: {at, sig: r.sig}, lookedStrokes: [...new Set([...d.lookedStrokes, stroke])].sort((a, b) => a - b)} : d);
      setMessage(`已记下：${char} 第 ${stroke} 笔看过（${r.file}${r.sig ? `，走势 ${r.sig}` : ''}）`);
    } catch (e: any) { setMessage(`没记上：${e.message || e}`); }
  };
  const unlook = async () => {
    try {
      await api('/api/median-looked', {char, stroke, remove: true});
      setData(d => d ? {...d, looked: null, lookedStrokes: d.lookedStrokes.filter(k => k !== stroke)} : d);
      setMessage(`已去掉 ${char} 第 ${stroke} 笔的看过记录`);
    } catch (e: any) { setMessage(`没去掉：${e.message || e}`); }
  };
  const toggle = (key: keyof typeof show) => setShow(s => ({...s, [key]: !s[key]}));
  const stats = useMemo(() => ({n: points.length, len: Math.round(lengthOf(points))}), [points]);
  const reviewChar = [...input.trim()][0] || char;

  return <div className="median-lab">
    <div className="median-lab-stage">
      <svg ref={boardRef} id="median-board" xmlns="http://www.w3.org/2000/svg" viewBox={vb.join(' ')}
           className={(space ? 'panning ' : '') + (dragging >= 0 ? 'dragging ' : '')}
           onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onContextMenu={evt => evt.preventDefault()}
           onWheel={evt => { evt.preventDefault(); zoomAt(evt.clientX, evt.clientY, Math.exp(evt.deltaY * 0.0015)); }}
           onDoubleClick={evt => { const idx = hitIndex(evt); if (idx >= 0) { push(); setPoints(pointsRef.current.filter((_, i) => i !== idx)); } }}>
        {data && <>
          {show.grid && <g>{gridLines(vb)}</g>}
          <g>{data.rings.map((ring, i) => <polygon key={i} points={ring.map(p => fmt(toScreen(p))).join(' ')} fill="#ededed" stroke="#999" strokeWidth={0.6 * scale}/>)}</g>
          {show.straight && <g>{data.straight.map((c, i) => <polyline key={i} points={c.points.map(p => fmt(toScreen(p))).join(' ')} fill="none" stroke="#0a0" strokeWidth={1.6 * scale} opacity={0.7}/>)}</g>}
          {show.outer && <g>{data.outer.map((run, i) => <polyline key={i} points={run.map(p => fmt(toScreen(p))).join(' ')} fill="none" stroke="#2980b9" strokeWidth={2.6 * scale} strokeLinejoin="round" strokeLinecap="round" opacity={0.9}/>)}</g>}
          {show.skeleton && <g>{data.skeleton.map((p, i) => <rect key={i} x={p[0] - 0.5 * scale} y={900 - p[1] - 0.5 * scale} width={scale} height={scale} fill="#888" opacity={0.6}/>)}</g>}
          {show.stations && <g>{data.legs.flatMap((leg, li) => (leg.stations ?? []).map((s, i) => <line key={`${li}-${i}`} x1={s.outer[0]} y1={900 - s.outer[1]} x2={s.inner[0]} y2={900 - s.inner[1]} stroke="#0a0" strokeWidth={0.5 * scale} opacity={0.5}/>))}</g>}
          {show.old && <g>
            <polyline points={data.old.map(p => fmt(toScreen(p))).join(' ')} fill="none" stroke="#000" strokeWidth={1.4 * scale} strokeDasharray={`${4 * scale} ${3 * scale}`} opacity={0.6}/>
            {data.old.map((p, i) => <circle key={i} cx={p[0]} cy={900 - p[1]} r={1.6 * scale} fill="#000" opacity={0.6}/>)}
            <circle cx={data.old[0][0]} cy={900 - data.old[0][1]} r={3.4 * scale} fill="none" stroke="#0a0" strokeWidth={1.2 * scale}/>
            <circle cx={data.old.at(-1)![0]} cy={900 - data.old.at(-1)![1]} r={3.4 * scale} fill="none" stroke="#06c" strokeWidth={1.2 * scale}/>
          </g>}
          <polyline points={points.map(p => fmt(toScreen(p))).join(' ')} fill="none" stroke="#d00" strokeWidth={1.8 * scale} strokeLinejoin="round" strokeLinecap="round"/>
          <g>{points.map((p, i) => <circle key={i} cx={p[0]} cy={900 - p[1]} r={radius} fill={i === 0 ? '#0c0' : i === points.length - 1 ? '#d00' : '#fff'} stroke="#d00" strokeWidth={radius * 0.55}/>)}</g>
          {hover >= 0 && points[hover] && <circle cx={points[hover][0]} cy={900 - points[hover][1]} r={radius * 1.3} fill="none" stroke="#d00" strokeWidth={1}/>}
        </>}
      </svg>
    </div>
    <aside className="median-lab-panel">
      <h1>{char} 第 {stroke} 笔 <small>{data?.feature ?? ''} · {data?.version ?? '产物中线'}</small></h1>
      <div className="row">
        <input value={input} onChange={e => setInput(e.target.value)} placeholder="字" size={4} maxLength={2}
               onKeyDown={e => { if (e.key === 'Enter' && [...input][0]) open([...input][0], 1); }}/>
        <button onClick={() => [...input][0] && open([...input][0], stroke)} disabled={![...input][0]}>加载</button>
        <button type="button" onClick={() => window.open(`#/review?char=${encodeURIComponent(reviewChar)}`, '_blank', 'noopener')}
                title={`在新标签页打开「${reviewChar}」的审查页`}>审查</button>
      </div>
      {data && <div className="strokes">{data.sequence.map((f, i) => <button key={i} className={i + 1 === stroke ? 'active' : ''} title={`第 ${i + 1} 笔 ${f}`} onClick={() => open(char, i + 1)}>{i + 1}<small>{f}</small>{data.savedStrokes.includes(i + 1) ? <b className="saved" title="已保存人工标准">●</b> : data.lookedStrokes.includes(i + 1) ? <i className="looked" title="看过，没问题">✓</i> : null}</button>)}</div>}
      <p className="hint">在轮廓上<b>点击</b>加点，<b>拖动</b>已有点改位置，<b>双击</b>一个点删除；<b>滚轮</b>缩放，<b>按住空格拖动</b>平移（触屏：单指点／拖，双指缩放平移）；⌘Z 撤销。自动中线没问题就点<b>看过，没问题</b>，只留痕、不存点。</p>
      <div className="row">
        <button onClick={undo}>撤销</button>
        <button onClick={() => { push(); setPoints([]); }} className="danger">清空</button>
        <button onClick={() => setPoints((data?.saved?.points ?? data?.prefill ?? []).map(p => [...p]))}>恢复预载</button>
        {data?.saved && <button onClick={() => setPoints(data.prefill.map(p => [...p]))} title="换成没有保存时预载的那条（按轮廓量算出的，或产物中线）">自动中线</button>}
        <button onClick={() => setView(base)}>复位视图</button>
      </div>
      <fieldset><legend>参考层</legend>
        <div className="row">
          <label><input type="checkbox" checked={show.outer} onChange={() => toggle('outer')}/> 外缘＝无衬线侧</label>
          <label><input type="checkbox" checked={show.straight} onChange={() => toggle('straight')}/> 平直端边</label>
          <label><input type="checkbox" checked={show.skeleton} onChange={() => toggle('skeleton')}/> 骨架</label>
          <label><input type="checkbox" checked={show.stations} onChange={() => toggle('stations')}/> 测站</label>
          <label><input type="checkbox" checked={show.old} onChange={() => toggle('old')}/> 现有中线</label>
          <label><input type="checkbox" checked={show.grid} onChange={() => toggle('grid')}/> 网格</label>
        </div>
      </fieldset>
      <div className="stats">点数 <b>{stats.n}</b>　总长 <b>{stats.len}</b></div>
      <div className="row">
        <button onClick={save} disabled={textError ? true : undefined}>保存（⌘S）</button>
        {data?.saved && <button onClick={unsave} className="danger">删除保存</button>}
        {data && !data.saved && (data.looked
          ? <button onClick={unlook} title="去掉这一笔的看过记录">取消看过</button>
          : <button onClick={look} disabled={dirty || undefined} title={dirty ? '画板上的点改过了；看过说的是预载的自动中线，先「恢复预载」' : '预载的自动中线没问题：不动点，只记一笔'}>看过，没问题</button>)}
      </div>
      <textarea value={text} onChange={e => onText(e.target.value)} spellCheck={false}
                placeholder="字形坐标（x 向右、y 向上，1024 栅格，与 medians 同一坐标系）的 [[x,y],…]；改这里画板会实时跟着变"/>
      <p className={'readout' + (textError ? ' error' : '')}>{textError || (error ? '' : '字形坐标换算：屏幕 y = 900 − 字形 y。')}</p>
      {error && <p className="error">{error}</p>}
      <p className="readout" role="status">{message}</p>
      {data && <details><summary>算法说明（{data.notes.length} 条）</summary>
        <ol>{data.notes.map((n, i) => <li key={i}>{n}</li>)}</ol>
        <p className="hint">外缘规则：横→下侧；竖、撇→左侧；提→下侧；点→右侧。产物里该笔{data.replaced ? '已按轮廓量替换' : data.median_source ? '沿用追踪中线（见门禁说明）' : '还是追踪中线（候选未按新规则重算）'}。</p>
      </details>}
    </aside>
  </div>;
}

function gridLines(vb: number[]) {
  const [x0, y0, w, h] = vb, out: React.ReactNode[] = [];
  for (let x = Math.floor(x0 / 50) * 50; x <= x0 + w; x += 50) {
    out.push(<line key={'v' + x} x1={x} y1={y0} x2={x} y2={y0 + h} stroke={x % 100 === 0 ? '#ccc' : '#e6e6e6'} strokeWidth={0.3 * w / 2048}/>);
    if (x % 100 === 0) out.push(<text key={'vt' + x} x={x + w / 2048} y={y0 + 8 * w / 2048} fontSize={5 * w / 2048} fill="#888">{x}</text>);
  }
  for (let y = Math.floor(y0 / 50) * 50; y <= y0 + h; y += 50) {
    out.push(<line key={'h' + y} x1={x0} y1={y} x2={x0 + w} y2={y} stroke={(900 - y) % 100 === 0 ? '#ccc' : '#e6e6e6'} strokeWidth={0.3 * w / 2048}/>);
    if ((900 - y) % 100 === 0) out.push(<text key={'ht' + y} x={x0 + w / 2048} y={y - w / 2048} fontSize={5 * w / 2048} fill="#888">{900 - y}</text>);
  }
  return out;
}
