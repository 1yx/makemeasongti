import React, {useEffect, useMemo, useRef, useState} from 'react';
import {colors, esc, medianPath, revealMask} from '../shared';

interface Props {
  candidate: any;
  onPlayed?: (completed: boolean) => void;
  disabled?: boolean;
  listenPlay?: boolean;
  onAutoRepair?: () => void;
}

// 逐笔动画：完整播放是人工验收前提；揭示走廊随笔画长度自适应，
// 短笔画的运笔方向必须可见（修复自固定 280 宽走廊的缺陷）。
export default function StrokePlayer({candidate, onPlayed, disabled, listenPlay, onAutoRepair}: Props) {
  const [progress, setProgress] = useState(1);
  const [showDifference, setShowDifference] = useState(true);
  const [enlarge, setEnlarge] = useState(true);
  const [difference, setDifference] = useState<{exact: string; enlarged: string} | null>(null);
  const frame = useRef(0);
  const playing = useRef(false);

  useEffect(() => {
    setProgress(1);
    setDifference(null);
    playing.current = false;
    cancelAnimationFrame(frame.current);
    onPlayed?.(false);
  }, [candidate?.revision]);

  useEffect(() => {
    if (!listenPlay) return;
    const play = () => start();
    window.addEventListener('songti:play', play);
    return () => {window.removeEventListener('songti:play', play); cancelAnimationFrame(frame.current); playing.current = false;};
  });

  useEffect(() => {
    if (!candidate || !showDifference) return;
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
  }, [candidate?.revision, showDifference]);

  const start = () => {
    const c = candidate;
    if (!c?.glyph?.medians?.length || !c.glyph.medians.every(Boolean)) return;
    cancelAnimationFrame(frame.current);
    playing.current = true;
    onPlayed?.(false);
    const started = performance.now();
    const duration = c.glyph.strokes.length * 450;
    const tick = (now: number) => {
      const p = Math.min(1, (now - started) / duration);
      setProgress(p);
      if (p < 1) frame.current = requestAnimationFrame(tick);
      else {
        playing.current = false;
        onPlayed?.(true);
      }
    };
    frame.current = requestAnimationFrame(tick);
  };

  const body = useMemo(() => {
    const c = candidate;
    if (!c?.glyph) return '';
    let out = `<path fill="#eee" d="${esc(c.path)}"/>`;
    const position = progress * c.glyph.strokes.length;
    for (let i = 0; i < c.glyph.strokes.length; i++) {
      if (progress < 1 && position <= i) continue;
      const m = c.glyph.medians[i];
      const p = position - i;
      const partial = progress < 1 && p < 1 && m;
      out += partial ? `<defs>${revealMask(m, p)}</defs>` : '';
      out += `<path d="${esc(c.glyph.strokes[i])}" fill="${colors[i % colors.length]}" ${partial ? 'mask="url(#reveal)"' : ''}/>`;
    }
    if (progress === 1 && showDifference && difference) {
      out += `<image href="${enlarge ? difference.enlarged : difference.exact}" width="1024" height="1024" pointer-events="none"/>`;
    }
    return `<g transform="translate(0 900) scale(1 -1)">${out}</g>`;
  }, [candidate, progress, showDifference, enlarge, difference]);

  const mediansReady = candidate?.glyph?.medians?.length && candidate.glyph.medians.every(Boolean);
  return <>
    <svg className="glyph" viewBox="0 0 1024 1024" aria-label="逐笔动画"
         dangerouslySetInnerHTML={{__html: body}}/>
    <button disabled={disabled || !mediansReady} onClick={start}>播放完整笔顺</button>
    <label>进度 <input type="range" min={0} max={1} step={0.001} value={progress}
                        onInput={e => {playing.current = false; cancelAnimationFrame(frame.current); setProgress(Number((e.target as HTMLInputElement).value));}}/></label>
    <label><input type="checkbox" checked={showDifference} onChange={e => setShowDifference(e.target.checked)}/>显示合成差异：粉红为缺失，青蓝为溢出</label>
    <label><input type="checkbox" checked={enlarge} onChange={e => setEnlarge(e.target.checked)}/>放大差异标记（5×5）</label>
    <button disabled={disabled || !candidate?.geometry || ['stale', 'failed'].includes(candidate.status)
      || candidate.raw?.length !== candidate.expected_count
      || !(candidate.geometry.missing_px || candidate.geometry.overflow_px) || !candidate.bridges.length}
            onClick={onAutoRepair}>算法自动补齐</button>
  </>;
}
