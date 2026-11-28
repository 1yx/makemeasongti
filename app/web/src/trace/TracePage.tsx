import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {api, colors, esc, medianPath, revealMask} from '../shared';

interface QueueRow {char: string; tier: number; count: number; missing: boolean; status: 'new' | 'draft' | 'reviewed'}
interface Sample {char: string; count: number; sequence: string; outline: string; medians: number[][][]; candidate_medians?: number[][][]; record: any}

// 描字页（iPad + Apple Pencil 优先）：在文津底字上逐笔描写中线，
// 生成逐笔轮廓并本地检查；草稿保存到 data/manual/{字}.json。
export default function TracePage({initialChar, initialParams}: {initialChar?: string; initialParams: URLSearchParams}) {
  // URL 参数与审查页一致：char 为当前字，charList 为待做字集合（按给出顺序排列），filter 为队列筛选。
  const charList = initialParams.get('charList') || '';
  const chars = useMemo(() => [...new Set([...charList])], [charList]);
  const defaultFilter = chars.length ? 'all' : 'missing';
  const [queue, setQueue] = useState<QueueRow[]>([]);
  const [filter, setFilter] = useState(() => initialParams.get('filter') || defaultFilter);
  const [current, setCurrent] = useState<string | null>(initialChar || null);
  const [sample, setSample] = useState<Sample | null>(null);
  const [medians, setMedians] = useState<number[][][]>([]);
  const [glyph, setGlyph] = useState<{strokes: string[]; medians: number[][][]} | null>(null);
  const [metrics, setMetrics] = useState<any>(null);
  const [reviewed, setReviewed] = useState(false);
  const [history, setHistory] = useState<number[][][]>([]);
  const [penOnly, setPenOnly] = useState(true);
  const [status, setStatus] = useState('加载中');
  const [note, setNote] = useState('');
  const [progress, setProgress] = useState(1);
  const [pathsText, setPathsText] = useState('');
  const [busy, setBusy] = useState(false);
  const activePointer = useRef<number | null>(null);
  const saveChain = useRef(Promise.resolve());
  const saveTimer = useRef<any>(null);

  // 清单模式只列清单内的字并按清单顺序排列；不在字库队列里的字不列出，但仍可由 char 直达。
  const restrict = useCallback((rows: QueueRow[]) => {
    if (!chars.length) return rows;
    const byChar = new Map(rows.map(r => [r.char, r]));
    return chars.map(char => byChar.get(char)).filter((r): r is QueueRow => !!r);
  }, [chars]);
  const listed = useMemo(() => restrict(queue), [restrict, queue]);
  const filtered = listed.filter(row => {
    switch (filter) {
      case 'missing': return row.missing && row.status !== 'reviewed';
      case 'draft': return row.status === 'draft';
      case 'new': return row.status !== 'reviewed';
      case 'reviewed': return row.status === 'reviewed';
      default: return true;
    }
  });

  const refreshQueue = useCallback(async () => {
    const rows = await api<QueueRow[]>('/api/trace/queue');
    setQueue(rows);
    return rows;
  }, []);

  const load = useCallback(async (char: string | null) => {
    if (!char) { setStatus('当前队列已完成，可切换其他队列'); return; }
    const data = await api<Sample>('/api/trace/glyph?char=' + encodeURIComponent(char));
    // 预填顺序：已保存草稿 → 自动候选中线（同字体坐标，含人工修正）→ makemeahanzi 参考中线 → 留空手描。
    const filled = data.record?.medians ?? (data.candidate_medians?.length ? data.candidate_medians : data.medians);
    setSample(data); setCurrent(char);
    setMedians(structuredClone(filled));
    setGlyph(data.record?.strokes?.length ? {strokes: data.record.strokes, medians: data.record.medians} : null);
    setMetrics(data.record?.metrics || null);
    setReviewed(data.record?.status === 'reviewed');
    setNote(data.record?.note || '');
    setPathsText(data.record?.strokes?.length ? JSON.stringify(data.record.strokes) : '');
    setHistory([]); setProgress(1);
    const source = data.record ? '草稿已恢复' : !filled.length ? '' : data.candidate_medians?.length ? '已填入自动候选中线' : '已填入参考中线';
    setStatus(`${char} 已加载${source ? '，' + source : ''}`);
  }, []);

  useEffect(() => {(async () => {
    const rows = restrict(await refreshQueue());
    // 清单模式从清单第一个字开始；默认队列跳到第一个缺中线且未审阅的字。
    const first = initialChar || (chars.length ? rows[0] : rows.find(r => r.missing && r.status !== 'reviewed') || rows[0])?.char;
    if (first) await load(first);
  })();}, []);

  useEffect(() => {
    const params = new URLSearchParams();
    if (current) params.set('char', current);
    if (charList) params.set('charList', charList);
    if (filter !== defaultFilter) params.set('filter', filter);
    window.history.replaceState(null, '', '#/trace?' + params);
  }, [current, charList, filter, defaultFilter]);

  const payload = () => sample && {
    char: sample.char, medians, strokes: glyph?.strokes || [], metrics,
    status: reviewed ? 'reviewed' : 'draft', human_confirmed: reviewed, note,
  };

  const save = useCallback(() => {
    if (!sample) return Promise.resolve();
    clearTimeout(saveTimer.current);
    const data = structuredClone(payload()!);
    saveChain.current = saveChain.current.catch(() => {}).then(() => api('/api/trace/save', data));
    return saveChain.current.then(() => {
      setQueue(q => q.map(r => r.char === data.char ? {...r, status: data.status} : r));
      setStatus(`${data.char} 已保存${data.status === 'reviewed' ? '并确认完成' : '草稿'}`);
    });
  }, [sample, medians, glyph, metrics, reviewed, note]);

  const autosave = () => {clearTimeout(saveTimer.current); saveTimer.current = setTimeout(() => save().catch(e => setStatus(e.message)), 350);};

  const invalidate = () => {
    setReviewed(false); setGlyph(null); setMetrics(null); setPathsText('');
    setMetrics(null);
    autosave();
  };

  const remember = () => setHistory(h => [...h.slice(-49), structuredClone(medians)]);

  const render = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !sample) return;
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, 1024, 1024);
    ctx.setTransform(1, 0, 0, -1, 0, 900);
    ctx.fillStyle = '#ddd';
    ctx.fill(new Path2D(sample.outline), 'evenodd');
    medians.forEach((s, i) => {
      if (!s.length) return;
      ctx.strokeStyle = colors[i % colors.length];
      ctx.lineWidth = 7; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.stroke(new Path2D(medianPath(s)));
    });
  }, [sample, medians]);

  useEffect(() => {render();}, [render]);

  const preview = (() => {
    if (!sample) return '';
    let paths = `<path d="${esc(sample.outline)}" fill="#ddd"/>`;
    if (glyph) {
      const pos = progress * glyph.strokes.length;
      paths += glyph.strokes.map((p, i) => {
        if (pos >= i + 1) return `<path d="${esc(p)}" fill="black"/>`;
        if (pos <= i) return '';
        return `<defs>${revealMask(glyph.medians[i], pos - i, 'trace-reveal')}</defs><path d="${esc(p)}" fill="black" mask="url(#trace-reveal)"/>`;
      }).join('');
    }
    return `<g transform="translate(0 900) scale(1 -1)">${paths}</g>`;
  })();

  const generate = async () => {
    if (!sample || busy) return;
    if (medians.length !== sample.count || medians.some(s => s.length < 2)) {
      setStatus(`需要 ${sample.count} 笔（每笔至少两个点），目前 ${medians.length} 笔`); return;
    }
    setBusy(true);
    try {
      const {rasterize, assign, measure} = await import('@scripts/technical-validation/geometry');
      const {alignMedians} = await import('@scripts/alignment-validation/alignment');
      const {restoreCrossings} = await import('@scripts/alignment-validation/alignment');
      const {restoreStrokeCaps} = await import('@scripts/stroke-cap-validation/caps');
      const mask = rasterize([sample.outline], 1024);
      let working = medians;
      if (!sample.record && sample.medians.length && JSON.stringify(medians) === JSON.stringify(sample.medians)) {
        remember();
        working = alignMedians(mask, medians).medians;
        setMedians(structuredClone(working));
      }
      const labels = assign(mask, working, 1024).labels;
      const crossed = restoreCrossings(mask, labels, working);
      const paths = restoreStrokeCaps(mask, crossed.paths, working).paths;
      setGlyph({strokes: paths, medians: structuredClone(working)});
      setPathsText(JSON.stringify(paths));
      const m = measure(paths, mask, working, 1024);
      setMetrics(m);
      setStatus('已生成逐笔轮廓，请逐笔播放核对');
      autosave();
    } catch (e: any) { setStatus(e.message || String(e)); }
    finally { setBusy(false); }
  };

  const toPoint = (e: React.PointerEvent) => {
    const b = canvasRef.current!.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1024, (e.clientX - b.left) * 1024 / b.width)),
      Math.max(-124, Math.min(900, 900 - (e.clientY - b.top) * 1024 / b.height)),
    ].map(x => Math.round(x * 100) / 100) as number[];
  };

  const canvasRef = useRef<HTMLCanvasElement>(null);

  const onPointerDown = (e: React.PointerEvent) => {
    if (busy || activePointer.current !== null) return;
    if (e.pointerType === 'touch' && penOnly) return;
    if (e.button > 0) return;
    e.preventDefault();
    activePointer.current = e.pointerId;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    remember();
    setMedians(m => [...m, [toPoint(e)]]);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (activePointer.current !== e.pointerId) return;
    setMedians(m => {
      const next = structuredClone(m);
      const stroke = next[next.length - 1];
      const p = toPoint(e);
      const last = stroke[stroke.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= 3) stroke.push(p);
      return next;
    });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (activePointer.current !== e.pointerId) return;
    activePointer.current = null;
    setMedians(m => {
      const next = structuredClone(m);
      const stroke = next[next.length - 1];
      if (stroke.length < 2 && stroke.length === 1) next.pop();
      return next;
    });
    invalidate();
  };

  const next = async (direction = 1) => {
    const rows = filtered;
    const index = rows.findIndex(r => r.char === current);
    const target = rows[index + direction];
    await save();
    if (target) await load(target.char);
    else setStatus('当前队列到末尾了，可切换队列');
  };

  const play = () => {
    if (!glyph) return;
    const started = performance.now();
    const duration = glyph.strokes.length * 450;
    const tick = (now: number) => {
      const p = Math.min(1, (now - started) / duration);
      setProgress(p);
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  return <>
    <h1>宋体描字</h1>
    <label>队列 <select value={filter} onChange={e => setFilter(e.target.value)}>
      <option value="missing">缺失中心线</option>
      <option value="draft">已保存草稿</option>
      <option value="new">全部未完成</option>
      <option value="reviewed">已审阅</option>
      <option value="all">全部字</option>
    </select></label>
    <label>当前字 <select value={current || ''} onChange={e => task_load(e.target.value)}>
      {filtered.map(r => <option key={r.char} value={r.char}>{r.char} · {r.count} 笔 · {r.tier}{r.status === 'draft' ? ' · 草稿' : ''}</option>)}
    </select></label>
    <button onClick={() => next(-1)}>上一个</button>
    <button onClick={() => next(1)}>保存并下一个</button>
    <p id="status" role="status">{status}</p>
    <div style={{display: 'grid', gridTemplateColumns: 'minmax(300px,650px) minmax(260px,1fr)', gap: 18}}>
      <section>
        <h2>{sample ? `${sample.char} · ${sample.count} 笔` : ''}</h2>
        <p>{sample ? `${medians.length}/${sample.count} 笔 · 五类码 ${sample.sequence}（1横 2竖 3撇 4点/捺 5折）` : ''}</p>
        <label><input type="checkbox" checked={penOnly} onChange={e => setPenOnly(e.target.checked)}/>触屏仅接受 Apple Pencil（鼠标也可用）</label>
        <canvas ref={canvasRef} className="trace" width={1024} height={1024} aria-label="描写汉字中心线"
                onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}/>
        <button onClick={() => {remember(); setMedians(m => m.slice(0, -1)); invalidate();}}>撤销一笔</button>
        <button onClick={() => {remember(); setMedians([]); setGlyph(null); setMetrics(null);}}>清空轨迹</button>
        <button disabled={busy} onClick={generate}>生成笔画</button>
        <button onClick={() => save().catch(e => setStatus(e.message))}>保存草稿</button>
        <div aria-label="删除指定轨迹">
          {medians.map((_, i) => (
            <button key={i} onClick={() => {remember(); setMedians(m => m.filter((_, j) => j !== i)); invalidate();}}>删除第 {i + 1} 笔</button>
          ))}
        </div>
      </section>
      <section>
        <h2>逐笔预览</h2>
        <svg className="glyph" viewBox="0 0 1024 1024" aria-label="逐笔动画" dangerouslySetInnerHTML={{__html: preview}}/>
        <button onClick={play} disabled={!glyph}>播放</button>
        <label>进度 <input type="range" min={0} max={1} step={0.001} value={progress}
                            onInput={e => setProgress(Number((e.target as HTMLInputElement).value))}/></label>
        <pre className="metrics">{metrics ? JSON.stringify({
          empty: metrics.empty_strokes, fragmented: metrics.fragmented_strokes,
          missing: metrics.missing_px, overflow: metrics.overflow_px,
          outside_points: metrics.strokes?.map((s: any) => s.median_points_outside),
        }, null, 2) : '描写后生成笔画'}</pre>
        <label><input type="checkbox" checked={reviewed}
                      onChange={e => {setReviewed(e.target.checked); setTimeout(autosave, 0);}}/>逐笔形状、笔顺及动画已人工确认</label><br/>
        <button onClick={() => {setReviewed(true); save().then(() => next(1)).catch(e => setStatus(e.message));}}>确认完成并下一个</button>
        <label>备注 <input value={note} onChange={e => {setNote(e.target.value); autosave();}}/></label>
        <details><summary>修改逐笔 SVG 轮廓</summary>
          <textarea value={pathsText} style={{width: '100%', height: 110}} onChange={e => setPathsText(e.target.value)}/>
          <button onClick={() => {
            try {
              const paths = JSON.parse(pathsText);
              setGlyph(g => g && {...g, strokes: paths});
              invalidate();
            } catch (e: any) { setStatus('轮廓 JSON 解析失败：' + e.message); }
          }}>采用轮廓并复查</button>
        </details>
      </section>
    </div>
  </>;

  async function task_load(char: string) {
    try { await save(); await load(char); } catch (e: any) { setStatus(e.message); }
  }
}
