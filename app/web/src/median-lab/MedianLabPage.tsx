import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {api} from '../shared';
import {prepareRings, snapNearest, advanceSnap, sliceRing, reconstructArc, hitRunHandle, hitRunBody} from '../../../lib/outline-snap.mjs';

// 中线画板（#/median-lab?char=元&stroke=4[&mode=outer]）：把一笔的轮廓放大到 2048×2048 的 SVG，支持两种编辑模式：
// 1. 「画中线」：预载按轮廓量（服务端 outline-median）算出的中线，点击加点、拖动改点、双击删点，「保存」（⌘S）写到 data/hand-medians/<字>.json
//    的 strokes（并由服务端写回候选与草稿）；自动中线没问题的笔点「看过，没问题」只留痕（looked，不存点）。
// 2. 「画外缘」：简单鼠标按下拖动沿轮廓边连续吸附画外缘（贴近拐角自动轻吸、防薄笔画跨边跳变、可跨半周不翻转、支持多段与拖动端点微调），
//    「保存外缘」（⌘S）写到同一份文件的 outer_edges（与手画中线、看过记录互相独立，不写回候选、草稿或验收产物）。
// 参考层：自动外缘（蓝）、手画外缘（紫）、平直端边、骨架、测站、现有产物中线、网格。字形坐标 x 向右、y 向上，屏幕 y = 900 − y。

interface Leg {len: number; line: {mu: number[]; d: number[]} | null; endDev: number | null; stations: {i: number; p: number[]; w: number; outer: number[]; inner: number[]}[] | null; center: number[][]}
interface Preview {
  char: string; stroke: number; feature: string; count: number; sequence: string[];
  version: string | null; gated: string | null;
  rings: number[][][]; straight: {ring: number; from: number; to: number; points: number[][]}[]; outer: number[][][]; viewBox: number[];
  old: number[][]; prefill: number[][]; notes: string[]; legs: Leg[]; skeleton: number[][];
  median_source: string | null; replaced: boolean;
  saved: {points: number[][]; saved_at: string} | null; savedStrokes: number[];
  looked: {at: string; sig: string | null} | null; lookedStrokes: number[];
  savedOuter: {runs: number[][][]; saved_at: string} | null; outerStrokes: number[];
}

type Mode = 'median' | 'outer';
interface OuterRun {ringIndex: number; uStart: number; uEnd: number; points: number[][]}
type OuterDrag =
  | {kind: 'new'; ringIndex: number; uStart: number; uCur: number; points: number[][]; corner: boolean}
  | {kind: 'endpoint'; runIndex: number; handle: 'start' | 'end'; ringIndex: number; fixedU: number; curU: number; corner: boolean};

const toScreen = (p: number[]): [number, number] => [p[0], 900 - p[1]];
const toGlyph = (q: {x: number; y: number}): [number, number] => [q.x, 900 - q.y];
const fmt = (p: number[]) => (+p[0]).toFixed(1) + ',' + (+p[1]).toFixed(1);
const roundPts = (pts: number[][]) => pts.map(p => p.map(v => Math.round(v * 10) / 10));
const lengthOf = (line: number[][]) => line.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - line[i][0], p[1] - line[i][1]), 0);
const parsePoints = (t: string): number[][] | null => {
  try {
    const v = JSON.parse(t);
    if (!Array.isArray(v) || v.some(p => !Array.isArray(p) || p.length !== 2 || !Number.isFinite(+p[0]) || !Number.isFinite(+p[1]))) return null;
    return v.map(p => [+p[0], +p[1]]);
  } catch { return null; }
};
const parseRuns = (t: string): number[][][] | null => {
  try {
    const v = JSON.parse(t);
    if (!Array.isArray(v)) return null;
    for (const run of v) {
      if (!Array.isArray(run) || run.length < 2) return null;
      if (run.some(p => !Array.isArray(p) || p.length !== 2 || !Number.isFinite(+p[0]) || !Number.isFinite(+p[1]))) return null;
    }
    return v.map(run => run.map(p => [+p[0], +p[1]]));
  } catch { return null; }
};

function hydrateRuns(prepared: ReturnType<typeof prepareRings>, rawRuns: number[][][] | undefined | null): OuterRun[] {
  if (!rawRuns?.length) return [];
  return rawRuns.map(run => reconstructArc(prepared, run) ?? {ringIndex: -1, uStart: 0, uEnd: 0, points: roundPts(run)});
}

export default function MedianLabPage({initialParams}: {initialParams: URLSearchParams}) {
  const charParam = initialParams.get('char') || '';
  const char = [...charParam][0] || '元';
  const stroke = Math.max(1, Number(initialParams.get('stroke')) || 1);
  const initialMode: Mode = initialParams.get('mode') === 'outer' ? 'outer' : 'median';

  const [mode, setMode] = useState<Mode>(initialMode);
  const modeRef = useRef<Mode>(mode);
  modeRef.current = mode;

  const [data, setData] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [input, setInput] = useState(char);

  // 中线编辑状态
  const [points, setPoints] = useState<number[][]>([]);
  const [text, setText] = useState('');
  const [textError, setTextError] = useState('');
  const [dragging, setDragging] = useState(-1);
  const [hover, setHover] = useState(-1);
  const pointsRef = useRef<number[][]>([]);
  const historyRef = useRef<number[][][]>([]);
  const suppressSync = useRef(false);
  pointsRef.current = points;

  // 外缘编辑状态
  const [outerRuns, setOuterRuns] = useState<OuterRun[]>([]);
  const [outerText, setOuterText] = useState('');
  const [outerTextError, setOuterTextError] = useState('');
  const [outerDrag, setOuterDrag] = useState<OuterDrag | null>(null);
  const [outerSnapHover, setOuterSnapHover] = useState<{pt: number[]; cursor: number[]; corner: boolean} | null>(null);
  const [outerHoverHandle, setOuterHoverHandle] = useState<{runIndex: number; handle: 'start' | 'end'} | null>(null);
  const [outerHoverRun, setOuterHoverRun] = useState(-1);
  const outerRunsRef = useRef<OuterRun[]>([]);
  const outerHistoryRef = useRef<OuterRun[][]>([]);
  const outerDragRef = useRef<OuterDrag | null>(null);
  const suppressOuterSync = useRef(false);
  outerRunsRef.current = outerRuns;

  const [message, setMessage] = useState('加载…');
  const [show, setShow] = useState({outer: true, handOuter: true, skeleton: false, stations: false, old: true, grid: false, straight: false});
  const [view, setView] = useState<number[] | null>(null);
  const boardRef = useRef<SVGSVGElement>(null);
  const [space, setSpace] = useState(false);
  const spaceRef = useRef(false);

  const preparedRings = useMemo(() => prepareRings(data?.rings ?? []), [data?.rings]);
  const preparedRingsRef = useRef(preparedRings);
  preparedRingsRef.current = preparedRings;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const d = await api<Preview>(`/api/median-preview?char=${encodeURIComponent(char)}&stroke=${stroke}`);
        if (cancelled) return;
        const prepared = prepareRings(d.rings);
        setData(d); setView(d.viewBox); setError('');
        setPoints((d.saved?.points ?? d.prefill).map(p => [...p])); historyRef.current = [];
        const runs = hydrateRuns(prepared, d.savedOuter?.runs);
        setOuterRuns(runs); outerHistoryRef.current = [];
        setOuterDrag(null); outerDragRef.current = null;
        if (modeRef.current === 'outer') {
          const ptsCount = runs.reduce((s, r) => s + r.points.length, 0);
          setMessage(d.savedOuter
            ? `已预载你 ${new Date(d.savedOuter.saved_at).toLocaleString('zh-CN', {hour12: false})} 保存的外缘 ${runs.length} 段（${ptsCount} 点），可拖动端点微调或继续画`
            : '画外缘模式：在轮廓边上按下并拖动即可吸附画线，贴近拐角自动吸住，⌘S 保存（不改候选或产物）');
        } else {
          const auto = `${d.version ? `已预载按轮廓量（${d.version}）的中线` : '已预载产物中线'} ${d.prefill.length} 点，拖动修正即可${d.gated ? `；该笔未通过门禁（${d.gated}），产物里沿用追踪中线` : ''}`;
          setMessage(d.saved ? `已预载你 ${new Date(d.saved.saved_at).toLocaleString('zh-CN', {hour12: false})} 保存的中线 ${d.saved.points.length} 点（可用「自动中线」换回）` : d.looked ? `${auto}；已于 ${new Date(d.looked.at).toLocaleString('zh-CN', {hour12: false})} 看过` : auto);
        }
      } catch (e: any) {
        if (!cancelled) { setError(e.message || String(e)); setMessage(''); }
      }
    })();
    return () => {cancelled = true;};
  }, [char, stroke]);

  // 中线画板 → 文本框（文本框自己改入时不同步回写）
  useEffect(() => {
    if (suppressSync.current) {suppressSync.current = false; return;}
    setText(points.length ? JSON.stringify(roundPts(points)) : '');
    setTextError('');
  }, [points]);

  // 外缘画板 → 文本框
  useEffect(() => {
    if (suppressOuterSync.current) {suppressOuterSync.current = false; return;}
    setOuterText(outerRuns.length ? JSON.stringify(outerRuns.map(r => roundPts(r.points))) : '');
    setOuterTextError('');
  }, [outerRuns]);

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
  const pushOuter = () => { outerHistoryRef.current.push(JSON.parse(JSON.stringify(outerRunsRef.current))); if (outerHistoryRef.current.length > 200) outerHistoryRef.current.shift(); };
  const undoOuter = () => { const h = outerHistoryRef.current; if (h.length) setOuterRuns(h.pop()!); else setOuterRuns([]); };

  const zoomAt = (clientX: number, clientY: number, factor: number) => {
    const board = boardRef.current; if (!board) return;
    const pt = board.createSVGPoint(); pt.x = clientX; pt.y = clientY;
    const q = pt.matrixTransform(board.getScreenCTM()!.inverse());
    const w = Math.max(40, Math.min(4000, vb[2] * factor)), h = w * vb[3] / vb[2];
    setView([q.x - (q.x - vb[0]) * w / vb[2], q.y - (q.y - vb[1]) * h / vb[3], w, h]);
  };
  // 换笔会重新预载，画板上没保存的改动会丢（用户 2026-12-13：邢 5 改过没存上，存下去的是自动中线）：先问一句；换笔时沿用当前模式
  const open = (c: string, k: number) => {
    if (unsavedRef.current && !window.confirm('画板上还有没保存的改动，换一笔会丢掉。确定换？')) return;
    location.hash = `#/median-lab?char=${encodeURIComponent(c)}&stroke=${k}${modeRef.current === 'outer' ? '&mode=outer' : ''}`;
  };

  const panRef = useRef<{x: number; y: number; view: number[]} | null>(null);
  const pinchRef = useRef<{d: number} | null>(null);
  const touchesRef = useRef(new Map<number, [number, number]>());

  const onDown = (evt: React.PointerEvent) => {
    (evt.currentTarget as Element).setPointerCapture(evt.pointerId);
    if (evt.pointerType === 'touch') {
      touchesRef.current.set(evt.pointerId, [evt.clientX, evt.clientY]);
      if (touchesRef.current.size === 2) {
        const [a, b] = [...touchesRef.current.values()];
        pinchRef.current = {d: Math.hypot(a[0] - b[0], a[1] - b[1])};
        setDragging(-1); outerDragRef.current = null; setOuterDrag(null);
        return;
      }
    }
    if (evt.button === 1 || spaceRef.current) { panRef.current = {x: evt.clientX, y: evt.clientY, view: vb}; return; }
    if (evt.pointerType === 'mouse' && evt.button !== 0) return;

    if (modeRef.current === 'outer') {
      const rings = preparedRingsRef.current;
      if (!rings.length) return;
      const q = toGlyph(svgPoint(evt));
      const touchMul = evt.pointerType === 'touch' ? 1.6 : 1;
      const handleHit = hitRunHandle(outerRunsRef.current, q, 24 * scale * touchMul);
      if (handleHit) {
        const run = outerRunsRef.current[handleHit.runIndex];
        if (run && run.ringIndex >= 0) {
          pushOuter();
          const handle = handleHit.handle as 'start' | 'end';
          const fixedU = handle === 'start' ? run.uEnd : run.uStart;
          const curU = handle === 'start' ? run.uStart : run.uEnd;
          const drag: OuterDrag = {kind: 'endpoint', runIndex: handleHit.runIndex, handle, ringIndex: run.ringIndex, fixedU, curU, corner: false};
          outerDragRef.current = drag; setOuterDrag(drag); setOuterSnapHover(null);
          return;
        }
      }
      const snap = snapNearest(rings, q, {cornerSnap: 18 * scale * touchMul});
      if (snap) {
        const drag: OuterDrag = {kind: 'new', ringIndex: snap.ringIndex, uStart: snap.u, uCur: snap.u, points: [snap.pt], corner: snap.corner};
        outerDragRef.current = drag; setOuterDrag(drag); setOuterSnapHover(null);
      }
      return;
    }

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

    if (modeRef.current === 'outer') {
      const rings = preparedRingsRef.current;
      if (!rings.length) return;
      const q = toGlyph(svgPoint(evt));
      const touchMul = evt.pointerType === 'touch' ? 1.6 : 1;
      const drag = outerDragRef.current;
      if (drag) {
        const ring = rings.find(r => r.ringIndex === drag.ringIndex);
        if (!ring) return;
        if (drag.kind === 'new') {
          const next = advanceSnap(ring, drag.uCur, drag.uStart, q, {cornerSnap: 18 * scale * touchMul});
          const pts = sliceRing(ring, drag.uStart, next.u);
          const updated: OuterDrag = {...drag, uCur: next.u, points: pts, corner: next.corner};
          outerDragRef.current = updated; setOuterDrag(updated);
        } else {
          const next = advanceSnap(ring, drag.curU, drag.fixedU, q, {cornerSnap: 18 * scale * touchMul});
          const uStart = drag.handle === 'start' ? next.u : drag.fixedU;
          const uEnd = drag.handle === 'start' ? drag.fixedU : next.u;
          const pts = sliceRing(ring, uStart, uEnd);
          const updated: OuterDrag = {...drag, curU: next.u, corner: next.corner};
          outerDragRef.current = updated; setOuterDrag(updated);
          setOuterRuns(outerRunsRef.current.map((r, i) => i === drag.runIndex ? {ringIndex: drag.ringIndex, uStart, uEnd, points: pts} : r));
        }
        return;
      }
      const handleHit = hitRunHandle(outerRunsRef.current, q, 24 * scale);
      if (handleHit) {
        setOuterHoverHandle({runIndex: handleHit.runIndex, handle: handleHit.handle as 'start' | 'end'});
        setOuterHoverRun(handleHit.runIndex);
        setOuterSnapHover(null);
      } else {
        setOuterHoverHandle(null);
        const bodyHit = hitRunBody(outerRunsRef.current, q, 20 * scale);
        setOuterHoverRun(bodyHit ? bodyHit.runIndex : -1);
        const snap = snapNearest(rings, q, {cornerSnap: 18 * scale});
        setOuterSnapHover(snap ? {pt: snap.pt, cursor: q, corner: snap.corner} : null);
      }
      return;
    }

    if (dragging >= 0) { const q = svgPoint(evt); const next = pointsRef.current.map((p, i) => i === dragging ? toGlyph(q) : p); setPoints(next); return; }
    setHover(hitIndex(evt));
  };

  const onUp = (evt: React.PointerEvent) => {
    touchesRef.current.delete(evt.pointerId); if (touchesRef.current.size < 2) pinchRef.current = null;
    panRef.current = null;
    setDragging(-1);
    const drag = outerDragRef.current;
    if (drag) {
      outerDragRef.current = null; setOuterDrag(null);
      if (drag.kind === 'new') {
        if (Math.abs(drag.uCur - drag.uStart) >= 3 && drag.points.length >= 2) {
          pushOuter();
          setOuterRuns([...outerRunsRef.current, {ringIndex: drag.ringIndex, uStart: drag.uStart, uEnd: drag.uCur, points: drag.points}]);
        }
      } else if (drag.kind === 'endpoint') {
        if (Math.abs(drag.curU - drag.fixedU) < 3) {
          setOuterRuns(outerRunsRef.current.filter((_, i) => i !== drag.runIndex));
        }
      }
    }
  };

  const onLeave = () => {
    if (outerDragRef.current || dragging >= 0) return;
    setHover(-1); setOuterSnapHover(null); setOuterHoverHandle(null); setOuterHoverRun(-1);
  };

  const onDoubleClick = (evt: React.MouseEvent) => {
    if (modeRef.current === 'outer') {
      const q = toGlyph(svgPoint(evt));
      const hit = hitRunHandle(outerRunsRef.current, q, 24 * scale) ?? hitRunBody(outerRunsRef.current, q, 20 * scale);
      if (hit) { pushOuter(); setOuterRuns(outerRunsRef.current.filter((_, i) => i !== hit.runIndex)); }
      return;
    }
    const idx = hitIndex(evt);
    if (idx >= 0) { push(); setPoints(pointsRef.current.filter((_, i) => i !== idx)); }
  };

  useEffect(() => {
    const down = (evt: KeyboardEvent) => {
      const tag = (evt.target as HTMLElement)?.tagName;
      if ((evt.metaKey || evt.ctrlKey) && evt.key === 's') {
        evt.preventDefault();
        if (modeRef.current === 'outer') saveOuterRef.current(); else saveRef.current();
        return;
      }
      if (tag === 'TEXTAREA' || tag === 'INPUT') return;
      if (evt.code === 'Space' && !spaceRef.current) { spaceRef.current = true; setSpace(true); evt.preventDefault(); }
      if ((evt.metaKey || evt.ctrlKey) && evt.key === 'z') {
        evt.preventDefault();
        if (modeRef.current === 'outer') undoOuter(); else undo();
      }
      if (evt.key === 'Backspace' || evt.key === 'Delete') {
        if (modeRef.current === 'outer') {
          if (outerRunsRef.current.length) { pushOuter(); setOuterRuns(outerRunsRef.current.slice(0, -1)); }
        } else if (pointsRef.current.length) {
          push(); setPoints(pointsRef.current.slice(0, -1));
        }
      }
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
  const onOuterText = (value: string) => {
    setOuterText(value);
    if (!value.trim()) { suppressOuterSync.current = true; setOuterRuns([]); setOuterTextError(''); return; }
    const parsed = parseRuns(value);
    if (parsed) { suppressOuterSync.current = true; setOuterRuns(hydrateRuns(preparedRingsRef.current, parsed)); setOuterTextError(''); }
    else setOuterTextError('不是 [[[x,y],…],…] 形式的 JSON（每段至少两点），改好后画板会跟着更新');
  };

  // 保存中线到 data/hand-medians/<字>.json（服务端校验字、笔号、坐标）；文本框里的 JSON 不合法时画板上的点还是旧的，先不让保存
  const save = async () => {
    if (textError) { setMessage('文本框里的 JSON 有误，改好后画板会跟着更新，再保存'); return; }
    if (pointsRef.current.length < 2) { setMessage('至少要两个点才能保存'); return; }
    const savedPoints = roundPts(pointsRef.current);
    try {
      // writeback：服务端把这一笔写回候选与草稿的结果（app/server/hand-median-writeback.mjs）；写回失败时带 reason
      const r = await api<{file: string; count: number; replaced: boolean; total: number; writeback?: {applied: boolean; reason?: string; accepted?: boolean; nudged?: number[]; nudgeLimit?: number}}>('/api/median-save', {char, stroke, points: savedPoints});
      setData(d => d ? {...d, saved: {points: savedPoints, saved_at: new Date().toISOString()}, savedStrokes: [...new Set([...d.savedStrokes, stroke])].sort((a, b) => a - b)} : d);
      const wb = r.writeback;
      // 存下来的点与预载的自动中线逐点相同时说一声：改过没生效（文本框 JSON 有误、换了笔又换回来）存下去的就是这条
      const sameAsAuto = !!data && JSON.stringify(savedPoints) === JSON.stringify(roundPts(data.prefill));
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

  // 保存手画外缘到 data/hand-medians/<字>.json 的 outer_edges（不写回候选或产物）
  const saveOuter = async () => {
    if (outerTextError) { setMessage('文本框里的 JSON 有误，改好后画板会跟着更新，再保存'); return; }
    const runs = outerRunsRef.current.map(r => roundPts(r.points)).filter(pts => pts.length >= 2);
    if (!runs.length) { setMessage('至少要在轮廓边上画一段外缘才能保存'); return; }
    try {
      const r = await api<{file: string; runCount: number; pointCount: number; replaced: boolean; total: number}>('/api/median-outer', {char, stroke, runs});
      setData(d => d ? {...d, savedOuter: {runs, saved_at: new Date().toISOString()}, outerStrokes: [...new Set([...d.outerStrokes, stroke])].sort((a, b) => a - b)} : d);
      setMessage(`已保存外缘到 ${r.file}：第 ${stroke} 笔 ${r.runCount} 段（${r.pointCount} 点）${r.replaced ? '（覆盖了之前的外缘）' : ''}，这个字共 ${r.total} 笔有外缘`);
    } catch (e: any) { setMessage(`保存外缘失败：${e.message || e}`); }
  };
  const saveOuterRef = useRef(saveOuter); saveOuterRef.current = saveOuter;
  const unsaveOuter = async () => {
    if (!data?.savedOuter || !confirm(`删除已保存的 ${char} 第 ${stroke} 笔外缘？`)) return;
    try {
      await api('/api/median-outer', {char, stroke, remove: true});
      setData(d => d ? {...d, savedOuter: null, outerStrokes: d.outerStrokes.filter(k => k !== stroke)} : d);
      setOuterRuns([]);
      setMessage(`已删除 ${char} 第 ${stroke} 笔的手画外缘`);
    } catch (e: any) { setMessage(`删除外缘失败：${e.message || e}`); }
  };

  // 看过，没问题：不动点，只记这一笔（服务端写 looked，带上预载中线的走势签名）；画板上的点改过时先不给记，看过说的是预载的自动中线
  const dirty = useMemo(() => !data || JSON.stringify(roundPts(points)) !== JSON.stringify(data.prefill), [points, data]);
  const unsavedMedian = useMemo(() => dirty && JSON.stringify(roundPts(points)) !== JSON.stringify(data?.saved?.points ?? null), [dirty, points, data]);
  const unsavedOuter = useMemo(() => {
    if (!data) return false;
    const cur = outerRuns.map(r => roundPts(r.points));
    const saved = data.savedOuter?.runs ?? [];
    return JSON.stringify(cur) !== JSON.stringify(saved);
  }, [outerRuns, data]);
  const unsaved = unsavedMedian || unsavedOuter;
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
  const outerStats = useMemo(() => {
    const active = outerDrag?.kind === 'new' && outerDrag.points.length >= 2 ? [...outerRuns, {points: outerDrag.points}] : outerRuns;
    return {
      runs: active.length,
      pts: active.reduce((s, r) => s + r.points.length, 0),
      len: Math.round(active.reduce((s, r) => s + lengthOf(r.points), 0)),
    };
  }, [outerRuns, outerDrag]);
  const reviewChar = [...input.trim()][0] || char;
  const isDragging = dragging >= 0 || outerDrag !== null;

  return <div className="median-lab">
    <div className="median-lab-stage">
      <svg ref={boardRef} id="median-board" xmlns="http://www.w3.org/2000/svg" viewBox={vb.join(' ')}
           data-mode={mode}
           className={(space ? 'panning ' : '') + (isDragging ? 'dragging ' : '') + (mode === 'outer' ? 'outer-mode ' : '')}
           onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onPointerLeave={onLeave}
           onContextMenu={evt => evt.preventDefault()}
           onWheel={evt => { evt.preventDefault(); zoomAt(evt.clientX, evt.clientY, Math.exp(evt.deltaY * 0.0015)); }}
           onDoubleClick={onDoubleClick}>
        {data && <>
          {show.grid && <g>{gridLines(vb)}</g>}
          <g>{data.rings.map((ring, i) => <polygon key={i} points={ring.map(p => fmt(toScreen(p))).join(' ')} fill="#ededed" stroke={mode === 'outer' ? '#777' : '#999'} strokeWidth={(mode === 'outer' ? 0.9 : 0.6) * scale}/>)}</g>
          {show.straight && <g>{data.straight.map((c, i) => <polyline key={i} points={c.points.map(p => fmt(toScreen(p))).join(' ')} fill="none" stroke="#0a0" strokeWidth={1.6 * scale} opacity={0.7}/>)}</g>}
          {show.outer && <g>{data.outer.map((run, i) => <polyline key={i} points={run.map(p => fmt(toScreen(p))).join(' ')} fill="none" stroke="#2980b9" strokeWidth={(mode === 'outer' ? 4.2 : 2.6) * scale} strokeDasharray={mode === 'outer' ? `${9 * scale} ${6 * scale}` : undefined} strokeLinejoin="round" strokeLinecap="round" opacity={mode === 'outer' ? 0.45 : 0.9}/>)}</g>}
          {show.skeleton && <g>{data.skeleton.map((p, i) => <rect key={i} x={p[0] - 0.5 * scale} y={900 - p[1] - 0.5 * scale} width={scale} height={scale} fill="#888" opacity={0.6}/>)}</g>}
          {show.stations && <g>{data.legs.flatMap((leg, li) => (leg.stations ?? []).map((s, i) => <line key={`${li}-${i}`} x1={s.outer[0]} y1={900 - s.outer[1]} x2={s.inner[0]} y2={900 - s.inner[1]} stroke="#0a0" strokeWidth={0.5 * scale} opacity={0.5}/>))}</g>}
          {show.old && <g opacity={mode === 'outer' ? 0.25 : 1}>
            <polyline points={data.old.map(p => fmt(toScreen(p))).join(' ')} fill="none" stroke="#000" strokeWidth={1.4 * scale} strokeDasharray={`${4 * scale} ${3 * scale}`} opacity={0.6}/>
            {data.old.map((p, i) => <circle key={i} cx={p[0]} cy={900 - p[1]} r={1.6 * scale} fill="#000" opacity={0.6}/>)}
            <circle cx={data.old[0][0]} cy={900 - data.old[0][1]} r={3.4 * scale} fill="none" stroke="#0a0" strokeWidth={1.2 * scale}/>
            <circle cx={data.old.at(-1)![0]} cy={900 - data.old.at(-1)![1]} r={3.4 * scale} fill="none" stroke="#06c" strokeWidth={1.2 * scale}/>
          </g>}
          <g opacity={mode === 'outer' ? 0.38 : 1}>
            <polyline points={points.map(p => fmt(toScreen(p))).join(' ')} fill="none" stroke="#d00" strokeWidth={1.8 * scale} strokeLinejoin="round" strokeLinecap="round"/>
            <g>{points.map((p, i) => <circle key={i} cx={p[0]} cy={900 - p[1]} r={radius} fill={i === 0 ? '#0c0' : i === points.length - 1 ? '#d00' : '#fff'} stroke="#d00" strokeWidth={radius * 0.55}/>)}</g>
          </g>
          {mode === 'median' && hover >= 0 && points[hover] && <circle cx={points[hover][0]} cy={900 - points[hover][1]} r={radius * 1.3} fill="none" stroke="#d00" strokeWidth={1}/>}

          {/* 画外缘模式：拐角磁吸提示点 */}
          {mode === 'outer' && <g data-outer-corners>
            {preparedRings.flatMap(r => r.corners.map((c, ci) => (
              <circle key={`${r.ringIndex}-${ci}`} cx={c.pt[0]} cy={900 - c.pt[1]} r={3.4 * scale} fill="#9333ea" opacity={0.35}/>
            )))}
          </g>}

          {/* 手画外缘层（紫线；在画外缘模式下带起止端点手柄，可拖动微调、双击删除） */}
          {show.handOuter && outerRuns.length > 0 && <g data-hand-outer>
            {outerRuns.map((run, i) => {
              const ptsStr = run.points.map(p => fmt(toScreen(p))).join(' ');
              const startPt = run.points[0], endPt = run.points[run.points.length - 1];
              const hovered = mode === 'outer' && outerHoverRun === i;
              return <g key={i} data-outer-run={i}>
                {hovered && <polyline points={ptsStr} fill="none" stroke="#c084fc" strokeWidth={13 * scale} strokeLinejoin="round" strokeLinecap="round" opacity={0.45}/>}
                <polyline points={ptsStr} fill="none" stroke="#9333ea" strokeWidth={6.5 * scale} strokeLinejoin="round" strokeLinecap="round" opacity={mode === 'outer' ? 0.95 : 0.85}/>
                {mode === 'outer' && startPt && endPt && <>
                  <circle cx={startPt[0]} cy={900 - startPt[1]} r={7 * scale} fill="#16a34a" stroke="#fff" strokeWidth={2.4 * scale}/>
                  <circle cx={endPt[0]} cy={900 - endPt[1]} r={7 * scale} fill="#9333ea" stroke="#fff" strokeWidth={2.4 * scale}/>
                  {outerHoverHandle?.runIndex === i && (() => {
                    const hp = outerHoverHandle.handle === 'start' ? startPt : endPt;
                    return <circle cx={hp[0]} cy={900 - hp[1]} r={11.5 * scale} fill="none" stroke="#9333ea" strokeWidth={2.2 * scale}/>;
                  })()}
                </>}
              </g>;
            })}
          </g>}

          {/* 正在拖动的新外缘预览 */}
          {mode === 'outer' && outerDrag?.kind === 'new' && outerDrag.points.length > 0 && <g data-outer-preview>
            {outerDrag.points.length >= 2 && <>
              <polyline points={outerDrag.points.map(p => fmt(toScreen(p))).join(' ')} fill="none" stroke="#c084fc" strokeWidth={13 * scale} strokeLinejoin="round" strokeLinecap="round" opacity={0.4}/>
              <polyline points={outerDrag.points.map(p => fmt(toScreen(p))).join(' ')} fill="none" stroke="#9333ea" strokeWidth={7 * scale} strokeLinejoin="round" strokeLinecap="round"/>
            </>}
            <circle cx={outerDrag.points[0][0]} cy={900 - outerDrag.points[0][1]} r={7 * scale} fill="#16a34a" stroke="#fff" strokeWidth={2.4 * scale}/>
            <circle cx={outerDrag.points.at(-1)![0]} cy={900 - outerDrag.points.at(-1)![1]} r={(outerDrag.corner ? 9 : 7) * scale} fill={outerDrag.corner ? '#fff' : '#9333ea'} stroke="#9333ea" strokeWidth={2.6 * scale}/>
          </g>}

          {/* 悬停时的边缘吸附指示（未按下前就能清楚看到吸到哪一条边、是否吸在拐角上） */}
          {mode === 'outer' && !outerDrag && outerSnapHover && <g data-outer-snap style={{pointerEvents: 'none'}}>
            {Math.hypot(outerSnapHover.cursor[0] - outerSnapHover.pt[0], outerSnapHover.cursor[1] - outerSnapHover.pt[1]) > 4 * scale && (
              <line x1={outerSnapHover.cursor[0]} y1={900 - outerSnapHover.cursor[1]} x2={outerSnapHover.pt[0]} y2={900 - outerSnapHover.pt[1]}
                    stroke="#9333ea" strokeWidth={2 * scale} strokeDasharray={`${6 * scale} ${4 * scale}`} opacity={0.55}/>
            )}
            {outerSnapHover.corner
              ? <rect x={outerSnapHover.pt[0] - 7 * scale} y={900 - outerSnapHover.pt[1] - 7 * scale}
                      width={14 * scale} height={14 * scale}
                      transform={`rotate(45 ${outerSnapHover.pt[0]} ${900 - outerSnapHover.pt[1]})`}
                      fill="#fff" stroke="#9333ea" strokeWidth={2.8 * scale}/>
              : <circle cx={outerSnapHover.pt[0]} cy={900 - outerSnapHover.pt[1]} r={7.5 * scale} fill="#fff" stroke="#9333ea" strokeWidth={2.6 * scale}/>}
          </g>}
        </>}
      </svg>
    </div>
    <aside className="median-lab-panel">
      <h1>{char} 第 {stroke} 笔 <small>{data?.feature ?? ''} · {data?.version ?? '产物中线'}</small></h1>
      <div className="row mode-switch" role="tablist" aria-label="编辑模式">
        <button type="button" role="tab" aria-selected={mode === 'median'} className={mode === 'median' ? 'active' : ''}
                onClick={() => setMode('median')}>画中线{unsavedMedian ? ' *' : ''}</button>
        <button type="button" role="tab" aria-selected={mode === 'outer'} className={mode === 'outer' ? 'active outer-tab' : 'outer-tab'}
                onClick={() => setMode('outer')}>画外缘{data?.savedOuter ? ' ◆' : ''}{unsavedOuter ? ' *' : ''}</button>
      </div>
      <div className="row">
        <input value={input} onChange={e => setInput(e.target.value)} placeholder="字" size={4} maxLength={2}
               onKeyDown={e => { if (e.key === 'Enter' && [...input][0]) open([...input][0], 1); }}/>
        <button onClick={() => [...input][0] && open([...input][0], stroke)} disabled={![...input][0]}>加载</button>
        <button type="button" onClick={() => window.open(`#/review?char=${encodeURIComponent(reviewChar)}`, '_blank', 'noopener')}
                title={`在新标签页打开「${reviewChar}」的审查页`}>审查</button>
      </div>
      {data && <div className="strokes">{data.sequence.map((f, i) => <button key={i} className={i + 1 === stroke ? 'active' : ''} title={`第 ${i + 1} 笔 ${f}`} onClick={() => open(char, i + 1)}>{i + 1}<small>{f}</small>{data.savedStrokes.includes(i + 1) ? <b className="saved" title="已保存人工标准">●</b> : data.lookedStrokes.includes(i + 1) ? <i className="looked" title="看过，没问题">✓</i> : null}{data.outerStrokes.includes(i + 1) ? <em className="outer-saved" title="已保存手画外缘">◆</em> : null}</button>)}</div>}

      {mode === 'median' ? <>
        <p className="hint">在轮廓上<b>点击</b>加点，<b>拖动</b>已有点改位置，<b>双击</b>一个点删除；<b>滚轮</b>缩放，<b>按住空格拖动</b>平移（触屏：单指点／拖，双指缩放平移）；⌘Z 撤销。自动中线没问题就点<b>看过，没问题</b>，只留痕、不存点。</p>
        <div className="row">
          <button onClick={undo}>撤销</button>
          <button onClick={() => { push(); setPoints([]); }} className="danger">清空</button>
          <button onClick={() => setPoints((data?.saved?.points ?? data?.prefill ?? []).map(p => [...p]))}>恢复预载</button>
          {data?.saved && <button onClick={() => setPoints(data.prefill.map(p => [...p]))} title="换成没有保存时预载的那条（按轮廓量算出的，或产物中线）">自动中线</button>}
          <button onClick={() => setView(base)}>复位视图</button>
        </div>
      </> : <>
        <p className="hint">在轮廓边附近<b>按下并拖动</b>画外缘，自动吸附到边缘、贴近拐角（紫点）会自动吸住；<b>拖动绿色／紫色端点</b>微调起止位置；可分多段画，<b>双击</b>某段删除，Backspace 删末段，⌘Z 撤销，⌘S 保存。</p>
        <div className="row">
          <button onClick={undoOuter}>撤销</button>
          <button onClick={() => { pushOuter(); setOuterRuns([]); }} className="danger">清空</button>
          {data?.savedOuter && <button onClick={() => { pushOuter(); setOuterRuns(hydrateRuns(preparedRings, data.savedOuter!.runs)); }}>恢复已保存</button>}
          <button onClick={() => setView(base)}>复位视图</button>
        </div>
      </>}

      <fieldset><legend>参考层</legend>
        <div className="row">
          <label><input type="checkbox" checked={show.outer} onChange={() => toggle('outer')}/> 自动外缘</label>
          <label><input type="checkbox" checked={show.handOuter} onChange={() => toggle('handOuter')}/> 手画外缘</label>
          <label><input type="checkbox" checked={show.straight} onChange={() => toggle('straight')}/> 平直端边</label>
          <label><input type="checkbox" checked={show.skeleton} onChange={() => toggle('skeleton')}/> 骨架</label>
          <label><input type="checkbox" checked={show.stations} onChange={() => toggle('stations')}/> 测站</label>
          <label><input type="checkbox" checked={show.old} onChange={() => toggle('old')}/> 现有中线</label>
          <label><input type="checkbox" checked={show.grid} onChange={() => toggle('grid')}/> 网格</label>
        </div>
      </fieldset>

      {mode === 'median' ? <>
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
      </> : <>
        <div className="stats outer-stats">外缘 <b>{outerStats.runs}</b> 段　点数 <b>{outerStats.pts}</b>　总长 <b>{outerStats.len}</b></div>
        <div className="row">
          <button onClick={saveOuter} disabled={outerTextError ? true : undefined}>保存外缘（⌘S）</button>
          {data?.savedOuter && <button onClick={unsaveOuter} className="danger">删除外缘</button>}
        </div>
        <textarea className="outer-textarea" value={outerText} onChange={e => onOuterText(e.target.value)} spellCheck={false}
                  placeholder="外缘各段的字形坐标 [[[x,y],…],…]；在画板上沿边按下拖动自动生成"/>
        <p className={'readout' + (outerTextError ? ' error' : '')}>{outerTextError || (error ? '' : '绿色＝起点，紫色＝终点；保存只写 outer_edges，不改候选或产物。')}</p>
      </>}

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
