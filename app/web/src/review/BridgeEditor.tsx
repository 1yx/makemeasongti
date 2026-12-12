import React, {useCallback, useEffect, useRef, useState} from 'react';
import {api, colors, esc, revealMask} from '../shared';

const BridgeHitLayer = React.memo(({markup}: {markup: string}) =>
  <g dangerouslySetInnerHTML={{__html: markup}}/>
);

// onSaved 返回上方重新生成与检查的 Promise；候选修订未变时编辑器不会重挂载，保存后据此重新读取状态。
interface Props {char: string; onSaved?: (char: string) => Promise<unknown>}

interface BridgeState {
  id: string; char: string; path: string; expected_count: number;
  raw: string[]; strokes: string[]; medians: (number[][] | null)[];
  bridges: number[][][]; preserve_bridges: number[][][]; endpoints: {point: number[]; corner: boolean}[];
  order: number[]; reversed: boolean[]; automatic_bridges: number[][][];
  auto_recovery: boolean; cap_precision: string; cut_style: string;
  bridgeJunctions?: {point: number[]}[];
  geometry?: any; log?: {message: string}[]; reference?: any; direction_fixed?: number[]; order_repaired?: [number, number][];
  // 改桥后服务端按区域身份把改桥前的笔序／方向带过来时的记录：kept／auto 为保留／按默认对应的区号，dropped 为改桥前已变的旧区号。
  remap?: {kept: number[]; auto: number[]; dropped: number[]};
}

// 修桥三栏：左切分桥（自动循环播放）· 中区域选择 · 右笔顺与方向。
// 嵌入审查页使用：保存后回调 onSaved，由父组件重新生成并同步检查。
export default function BridgeEditor({char, onSaved}: Props) {
  const [state, setState] = useState<BridgeState | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [endpoint, setEndpoint] = useState<number[] | null>(null);
  const [constructing, setConstructing] = useState<number[][] | null>(null);
  const [history_, setHistory] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [saved, setSaved] = useState('');
  const [progress, setProgress] = useState(1);
  const [inkProgress, setInkProgress] = useState(0);
  const [showAllPoints, setShowAllPoints] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [dragged, setDragged] = useState<number | null>(null);
  const [dragArmed, setDragArmed] = useState<number | null>(null);
  // 录制笔顺：null 为未录制；数组为已点选的区域下标，按点击先后即笔顺。
  const [recording, setRecording] = useState<number[] | null>(null);
  const handlePressed = useRef(false);
  const inkAnchor = useRef(0);
  const frameRef = useRef(0);

  const load = useCallback(async () => {
    const id = 'production-' + char.codePointAt(0).toString(16);
    const next = await api<BridgeState>('/api/state?id=' + id);
    setState(next); setSelected(new Set()); setEndpoint(null); setHistory([]); setProgress(1); setRecording(null);
    setStatus(`${next.char}：提取 ${next.raw.length} 笔 / 规范 ${next.expected_count} 笔 · ${next.bridges.length} 条桥`);
  }, [char]);

  useEffect(() => {load().catch(e => setStatus(e.message));}, [load]);
  useEffect(() => {inkAnchor.current = performance.now();}, [state?.bridges, state?.order]);

  // 左画布墨迹层循环播放（仅示意当前切分的覆盖，不表示运笔方向）。
  useEffect(() => {
    const loop = (now: number) => {
      setInkProgress(now);
      frameRef.current = requestAnimationFrame(loop);
    };
    frameRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frameRef.current);
  }, []);

  const editState = () => state && {
    id: state.id, bridges: structuredClone(state.bridges), preserve_bridges: structuredClone(state.preserve_bridges || []),
    cap_precision: state.cap_precision || 'native', cut_style: state.cut_style || 'straight',
    auto_recovery: state.auto_recovery ?? true, order: [...state.order], reversed: [...state.reversed],
  };

  const edit = async (changes: any) => {
    const before = editState()!;
    const next = await api<BridgeState>('/api/edit', {...before, ...changes});
    if (changes.action === 'add_bridge' && next.bridges.length > before.bridges.length + 1)
      setStatus('已加入新桥，并补齐交叉处的配对桥');
    else if (next.remap?.auto?.length)
      setStatus(`其余笔的顺序与方向已沿用；区域 ${next.remap.auto.map(i => i + 1).join('、')} 按默认对应，请在右侧复核`);
    setHistory(h => [...h.slice(-49), before]);
    setState(next); setEndpoint(null); setSelected(new Set()); setProgress(1); setRecording(null);
    return next;
  };

  const task = useCallback(async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); } catch (e: any) { setStatus(e.message || String(e)); }
    finally { setBusy(false); }
  }, [busy]);

  const toggle = (i: number) => setSelected(prev => {
    const next = new Set(prev);
    next.has(i) ? next.delete(i) : next.add(i);
    return next;
  });

  const clickStroke = (region: number) => {
    if (recording === null) { toggle(region); return; }
    if (recording.includes(region)) { setStatus(`区域 ${region + 1} 已录为第 ${recording.indexOf(region) + 1} 笔`); return; }
    const next = [...recording, region];
    if (next.length < state!.order.length) { setRecording(next); return; }
    setRecording(null);
    if (next.every((r, k) => r === state!.order[k])) { setStatus('录制的顺序与当前笔顺相同'); return; }
    task(async () => { await edit({action: 'reorder', order: next}); setStatus(`已按录制顺序保存笔顺（${next.length} 笔）`); });
  };

  const moveStroke = (from: number, to: number) => {
    if (from === to || to < 0 || !state || to >= state.order.length) return;
    task(async () => {
      const order = [...state.order];
      order.splice(to, 0, order.splice(from, 1)[0]);
      await edit({action: 'reorder', order});
    });
  };

  const activate = (target: HTMLElement, event?: React.MouseEvent) => {
    if (busy || !state) return;
    if (recording !== null) { setStatus('录制笔顺中：请在「笔画区域与笔顺」里点选笔画，或点「放弃录制」'); return; }
    const pointEl = target.closest('[data-point]') as HTMLElement | null;
    let p = pointEl?.dataset.point?.split(',').map(Number) ?? null;
    // Endpoints can overlap visually. Resolve a pointer hit by its distance
    // in SVG coordinates, including zoom and the flipped glyph axis. The pick
    // radius stays 30 units on screen at any zoom, so it is divided by zoom here.
    if (event && (constructing || pointEl)) {
      const svg = event.currentTarget as unknown as SVGSVGElement;
      const transform = svg.getScreenCTM();
      if (transform) {
        const {x,y} = new DOMPoint(event.clientX,event.clientY).matrixTransform(transform.inverse());
        let nearest = 30 / zoom;
        for (const e of points) {
          const distance = Math.hypot(e.point[0]-x,e.point[1]-(900-y));
          if (distance < nearest) { nearest = distance; p = e.point; }
        }
      }
    }
    if (constructing) {
      if (!p) return;
      if (constructing.some(q => q.join(',') === p!.join(','))) return;
      const next = [...constructing, p];
      if (next.length < 4) { setConstructing(next); return; }
      const [a1, a2, b1, b2] = next;
      const d1 = [a2[0] - a1[0], a2[1] - a1[1]], d2 = [b2[0] - b1[0], b2[1] - b1[1]];
      const den = d1[0] * d2[1] - d1[1] * d2[0];
      if (!den) { setStatus('两条构造线平行，无交点'); setConstructing(null); return; }
      const t = ((b1[0] - a1[0]) * d2[1] - (b1[1] - a1[1]) * d2[0]) / den;
      const cross = [a1[0] + t * d1[0], a1[1] + t * d1[1]];
      setConstructing(null);
      task(async () => {
        const s = await api<BridgeState>('/api/edit', {id: state.id, action: 'add_endpoint', point: cross, lines: next,
          bridges: state.bridges, preserve_bridges: state.preserve_bridges, cap_precision: state.cap_precision,
          cut_style: state.cut_style, auto_recovery: state.auto_recovery, order: state.order, reversed: state.reversed});
        setState(s);
        setSaved('已在交点处新增端点');
      });
      return;
    }
    const bridge = target.closest('[data-bridge]') as HTMLElement | null;
    const point = p;
    if (bridge && !pointEl) {
      task(() => edit({action: 'remove_bridge', bridges: state.bridges.filter((_, i) => i !== Number(bridge.dataset.bridge)), order: undefined, reversed: undefined}));
    } else if (point) {
      const p = point;
      if (!endpoint) { setEndpoint(p); return; }
      if (endpoint.join(',') === p.join(',')) { setEndpoint(null); return; }
      const a = endpoint;
      // 如果这对端点已有桥，切换为删桥
      const k = b => b.map(q => q.join(',')).sort().join('|');
      const existing = state.bridges.findIndex(b => k(b) === k([a, p]));
      if (existing >= 0) {
        setEndpoint(null);
        task(() => edit({action: 'remove_bridge', bridges: state.bridges.filter((_, i) => i !== existing), order: undefined, reversed: undefined}));
        return;
      }
      task(() => edit({action: 'add_bridge', bridges: [...state.bridges, [a, p]], order: undefined, reversed: undefined}));
    }
  };

  const save = () => task(async () => {
    if (!state) return;
    const next = await api<BridgeState>('/api/edit', {...editState()!, action: 'save'});
    setState(next);
    setSaved('修桥草稿已保存到项目 data/bridges/');
    setStatus('已保存，正在同步上方候选…');
    try { await onSaved?.(state.char); } finally { await load(); }
  });

  const undo = () => task(async () => {
    if (!history_.length) { setStatus('没有可撤销的修改'); return; }
    const previous = history_.at(-1)!;
    const next = await api<BridgeState>('/api/edit', {...previous, action: 'undo'});
    setHistory(h => h.slice(0, -1));
    setState(next); setSelected(new Set()); setEndpoint(null); setRecording(null);
  });

  const resetAuto = () => task(async () => {
    const input = await api<BridgeState>('/api/state?id=' + state!.id + '&default=1');
    await edit({action: 'restore_auto', bridges: input.automatic_bridges, auto_recovery: true, order: undefined, reversed: undefined});
  });

  const merge = () => task(async () => {
    if (selected.size < 2) throw Error('先选择至少两个区域');
    await edit({action: 'merge', selected: [...selected], order: undefined, reversed: undefined});
  });

  const playRight = () => {
    const started = performance.now(), duration = (state?.order.length || 1) * 600;
    const tick = (now: number) => {
      const p = Math.min(1, (now - started) / duration);
      setProgress(p);
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  const strokesInner = (p: number, interactive: boolean, ink: boolean) => {
    if (!state) return '';
    const position = p * state.order.length;
    let body = `<path d="${esc(state.path)}" fill="#eee"/>`;
    for (let n = 0; n < state.order.length; n++) {
      const i = state.order[n], d = state.strokes[i];
      if (p < 1 && position <= n) continue;
      const m = state.medians[i];
      const partial = p < 1 && position < n + 1 && m;
      const points = m && state.reversed[i] ? [...m].reverse() : m;
      const maskId = ink ? 'ink-reveal' : 'stroke-reveal';
      // 录制笔顺时：已录的笔画变暗、描边并标上序号，未录的保持原色等待点选。
      const recorded = interactive && recording !== null ? recording.indexOf(i) : -1;
      const attrs = ink ? '' : interactive
        ? ` data-stroke="${i}" opacity="${recording !== null ? (recorded >= 0 ? 0.45 : 1) : selected.size && !selected.has(i) ? 0.35 : 1}" stroke="${recorded >= 0 || selected.has(i) ? '#111' : 'none'}" stroke-width="4"`
        : '';
      body += partial && points ? `<defs>${revealMask(points, position - n, maskId)}</defs>` : '';
      body += `<path d="${esc(d)}" fill="${interactive ? colors[i % colors.length] : 'black'}"${attrs} ${partial ? `mask="url(#${maskId})"` : ''}/>`;
      if (recorded >= 0 && points)
        body += `<text transform="translate(${points[Math.floor(points.length / 2)].join(' ')}) scale(1,-1)" font-size="64" font-weight="700" text-anchor="middle" dominant-baseline="central" fill="#fff" stroke="#000" stroke-width="6" stroke-linejoin="round" paint-order="stroke" pointer-events="none">${recorded + 1}</text>`;
    }
    return body;
  };

  if (!state) return <p>{status || '加载修桥状态…'}</p>;

  const activeKey = endpoint ? endpoint.join(',') : '';
  const isRecording = recording !== null;
  const points = state.endpoints.filter(e => showAllPoints || e.corner || e.point.join(',') === activeKey);
  const duration = Math.max(1, state.order.length) * 600;
  const inkP = ((inkProgress - inkAnchor.current) % duration) / duration;
  // 端点圆、标签与构造标记的尺寸按放大倍率反算：放大只放大字形，标记在屏幕上的大小不变。
  const fixed = (n: number) => +(n / zoom).toFixed(2);
  const bridgesSvg = `<g transform="translate(0 900) scale(1 -1)">`
    + (constructing || []).map((p, i) => {
      // 已选构造点连成线并延伸到画布边缘
      if (i % 2) return '';
      const a = constructing![i], b = constructing![i + 1];
      if (!b) return `<circle cx="${a[0]}" cy="${a[1]}" r="${fixed(14)}" fill="#0a0"/>`;
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const far = 2000 / (Math.hypot(dx, dy) || 1);
      return `<line x1="${a[0] - dx * far}" y1="${a[1] - dy * far}" x2="${a[0] + dx * far}" y2="${a[1] + dy * far}" stroke="#0a0" stroke-width="${fixed(5)}" stroke-dasharray="${fixed(14)} ${fixed(10)}"/>`;
    }).join('')
    + state.bridges.map((b, i) =>
      `<line data-bridge="${i}" x1="${b[0][0]}" y1="${b[0][1]}" x2="${b[1][0]}" y2="${b[1][1]}" stroke="transparent" stroke-width="22"/>` +
      `<line data-bridge="${i}" x1="${b[0][0]}" y1="${b[0][1]}" x2="${b[1][0]}" y2="${b[1][1]}" stroke="#e22" stroke-width="4"/>`).join('')
    + points.map((e, pi) => {
      const junction = state.bridgeJunctions?.some(({point}) => point.join(',') === e.point.join(','));
      const offset = junction ? fixed(20) : 0;
      return `<circle data-point="${e.point.join(',')}" cx="${e.point[0]}" cy="${e.point[1]}" r="${fixed(junction ? 6 : 22)}" fill="${e.point.join(',') === activeKey ? '#8623be' : e.corner ? '#e22' : '#555'}" fill-opacity="${e.point.join(',') === activeKey ? 0.6 : 0.3}" stroke="${e.point.join(',') === activeKey ? '#8623be' : e.corner ? '#e22' : '#555'}" stroke-width="${fixed(3)}"/><text transform="translate(${e.point[0] - offset},${e.point[1] + offset}) scale(1,-1)" font-size="${fixed(pi >= 36 ? 18 : 22)}" text-anchor="middle" dominant-baseline="central" pointer-events="none" fill="${e.point.join(',') === activeKey ? '#fff' : '#222'}" font-weight="700">${pi.toString(36).toUpperCase()}</text>`;
    }).join('')
    + `</g>`;

  const missingMedians = state.medians.map((m, i) => m ? null : i + 1).filter(Boolean);
  const logText = [
    `合成缺失 ${state.geometry?.missing_px ?? '?'} 像素 / 溢出 ${state.geometry?.overflow_px ?? '?'} 像素；碎片区域 ${state.geometry?.fragmented_strokes?.join('、') || '无'}（几何指标不代表笔顺正确）`,
    ...(state.log || []).map(l => l.message),
    ...(state.direction_fixed?.length ? [`方向标记按当前追踪中线重取（原先画反了）：第 ${state.direction_fixed.join('、')} 笔`] : []),
    ...(state.order_repaired?.length ? [`名形不符，对位已对调（进复看）：${state.order_repaired.map(([a, b]) => `第 ${a}、${b} 笔`).join('；')}`] : []),
    missingMedians.length ? `中线生成失败区域：${missingMedians.join('、')}` : '全部候选已自动生成中线',
  ].join('\n');

  return <>
    <section className="bridge-panel" id="bridge-panel">
      <h3>切分桥 · {state.char}</h3>
      <div className="bridge-scroll">
        <svg viewBox="0 0 1024 1024" style={{width: `${zoom * 100}%`}} aria-label="切分桥编辑区"
             onClick={e => activate(e.target as HTMLElement, e)}>
          <g transform="translate(0 900) scale(1 -1)" pointerEvents="none"
             dangerouslySetInnerHTML={{__html: strokesInner(inkP, false, true)}}/>
          <BridgeHitLayer markup={bridgesSvg}/>
        </svg>
      </div>
      <label>放大 <input type="range" min={1} max={6} step={0.5} value={zoom}
                          onInput={e => setZoom(Number((e.target as HTMLInputElement).value))}/></label>
      <label><input type="checkbox" checked={showAllPoints} onChange={e => setShowAllPoints(e.target.checked)}/>显示所有端点</label>
      <button onClick={() => { setConstructing(constructing ? null : []); setEndpoint(null); }} disabled={isRecording}
              style={constructing ? {background: '#dfd', borderColor: '#0a0'} : undefined}>
        {constructing ? `取消构造（已选 ${(constructing).length}/4 点）` : '新增端点'}
      </button>
      <button disabled={busy || !endpoint || isRecording} onClick={() => task(async () => {
        await edit({action: 'project_up', point: endpoint});
        setStatus('已连接到正上方最近的切分桥');
      })}>向上建桥</button>
      <button onClick={() => setEndpoint(null)} disabled={!endpoint}>取消选点</button>
      <button onClick={undo} disabled={busy || !history_.length || isRecording}>撤销加桥</button>
    </section>
    <section className="bridge-panel" id="bridge-tools-panel">
      <h3>切分桥操作</h3>
      <p className="bridge-status">{status}{isRecording ? ` · 录制笔顺中：已录 ${recording!.length} / ${state.order.length}` : ''}{endpoint ? ' · 请再选一个端点' : ''} · 已选 {selected.size} 块</p>
      <p className="bridge-hint">点击红线删桥；依次选两个端点加桥。修改自动保存为草稿；“保存修桥”后左侧候选同步更新。</p>
      <div className="bridge-tools">
        <button disabled={busy || isRecording} onClick={resetAuto}>恢复自动桥</button>
        <button disabled={busy || isRecording} onClick={save}>保存修桥</button>
        <span className="saved-hint">{saved}</span>
      </div>
    </section>
    <section className="bridge-panel" id="strokes-panel">
      <h3>笔画区域与笔顺</h3>
      <svg className="glyph" viewBox="0 0 1024 1024" aria-label="笔画区域选择区"
           onClick={e => {const p = (e.target as HTMLElement).closest('[data-stroke]'); if (p) clickStroke(Number((p as HTMLElement).dataset.stroke));}}
           dangerouslySetInnerHTML={{__html: `<g transform="translate(0 900) scale(1 -1)">${strokesInner(progress, true, false)}</g>`}}/>
      {isRecording && <p className="bridge-hint">录制笔顺：按书写顺序点击各笔画，数字为已录顺序，录完自动保存；点错请「放弃录制」重来。</p>}
      <label>进度 <input type="range" min={0} max={1} step={0.001} value={progress}
                          onInput={e => setProgress(Number((e.target as HTMLInputElement).value))}/></label>
      <button onClick={playRight}>播放</button>
    </section>
    <section className="bridge-panel" id="order-panel">
      <h3>笔顺与方向</h3>
      <ol id="order">
        {state.order.map((rawIndex, position) => (
          <li key={position} className={selected.has(rawIndex) ? 'selected' : ''}
              style={{borderLeftColor: colors[rawIndex % colors.length], borderLeftWidth: 6}}
              draggable={!busy && dragArmed === position && !isRecording}
              onPointerDown={e => { if ((e.target as HTMLElement).closest('.drag-handle')) setDragArmed(position); }}
              onDragStart={e => { if (dragArmed !== position) {e.preventDefault(); return;} setDragged(position); }}
              onDragOver={e => { if (dragged === null || busy) return; e.preventDefault(); }}
              onDrop={e => {
                if (dragged === null || busy) return;
                e.preventDefault();
                const from = dragged;
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                let to = position + (e.clientY >= rect.top + rect.height / 2 ? 1 : 0);
                if (from < to) to--;
                setDragged(null);
                moveStroke(from, to);
              }}
              onDragEnd={() => {setDragged(null); setDragArmed(null);}}
              onPointerUp={() => setDragArmed(null)}
              onClick={e => {
                if (isRecording) return;
                if (handlePressed.current) {handlePressed.current = false; return;}
                if ((e.target as HTMLElement).closest('button')) return;
                toggle(rawIndex);
              }}
              onKeyDown={e => {
                if (!e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
                e.preventDefault();
                moveStroke(position, position + (e.key === 'ArrowUp' ? -1 : 1));
              }}>
            <button className="drag-handle" title="按住拖动排序"
                    onPointerDown={() => {handlePressed.current = true;}}>⠿</button>
            <span className="order-label">第 {position + 1} 笔：区域 {rawIndex + 1}{state.medians[rawIndex] ? '' : '（中线未生成）'}{recording?.includes(rawIndex) ? `（已录为第 ${recording.indexOf(rawIndex) + 1} 笔）` : ''}</span>
            <button disabled={busy || isRecording} onClick={() => task(async () => {
              const reversed = [...state.reversed];
              reversed[rawIndex] = !reversed[rawIndex];
              await edit({action: 'reverse', reversed});
            })}>{state.reversed[rawIndex] ? '方向：已反转' : '反转方向'}</button>
          </li>
        ))}
      </ol>
      <button disabled={busy || isRecording || selected.size < 2} onClick={merge}>合并所选区域</button>
      <button disabled={busy || isRecording} onClick={() => task(() => edit({action: 'restore_order', order: undefined, reversed: undefined}))}>恢复提取的笔顺与方向</button>
      <button disabled={busy && !isRecording} onClick={() => {
        if (isRecording) { setRecording(null); setStatus('已放弃录制'); return; }
        setRecording([]); setSelected(new Set()); setConstructing(null); setEndpoint(null); setProgress(1); setStatus('');
      }}>{isRecording ? '放弃录制' : '录制笔顺'}</button>
      <pre className="metrics">{logText}</pre>
    </section>
  </>;
}
