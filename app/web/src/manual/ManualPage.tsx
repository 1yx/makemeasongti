import React, {useCallback, useEffect, useRef, useState} from 'react';
import {api, colors, esc, medianPath} from '../shared';

interface Props {initialChar?: string}

// 逐笔轮廓与中线修复：以当前候选为起点，编辑每笔轮廓（SVG path 文本）
// 与中线（点击画布加点），共用 geometry 实时检查，保存到 data/manual/{码点}.json。
export default function ManualPage({initialChar}: Props) {
  const [char, setChar] = useState(initialChar || '');
  const [id, setId] = useState('');
  const [path, setPath] = useState('');
  const [strokes, setStrokes] = useState<string[]>([]);
  const [medians, setMedians] = useState<(number[][] | null)[]>([]);
  const [selected, setSelected] = useState(0);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');
  const [metricsText, setMetricsText] = useState('先载入一个字。点击笔画选中，再点击画布为该笔添加中线点；退格撤销最后一点。');

  const load = useCallback(async (ch: string) => {
    await api('/api/trace/queue');  // ensure prepared side effects noop; state endpoint auto-registers below
    const stateId = 'production-' + ch.codePointAt(0).toString(16);
    const candidate = await api<any>('/api/state?id=' + stateId);
    const saved = await api<any>('/api/manual?char=' + encodeURIComponent(ch));
    setId(stateId); setChar(ch); setPath(candidate.path);
    setStrokes(candidate.order.map((i: number) => candidate.strokes[i]));
    setMedians(candidate.order.map((i: number) => candidate.medians[i]
      ? (candidate.reversed[i] ? [...candidate.medians[i]].reverse() : [...candidate.medians[i]])
      : null));
    setSelected(0);
    if (saved.manual) {
      setStrokes(saved.manual.strokes.map((s: string) => s));
      setMedians(saved.manual.medians.map((m: number[][]) => m.map((p: number[]) => [...p])));
      setMessage('已载入人工记录（' + (saved.manual.updated_at || '') + '）');
    } else setMessage('已载入当前候选，可直接修改');
    history.replaceState(null, '', `#/manual?char=${ch}`);
  }, []);

  useEffect(() => {if (initialChar) load(initialChar).catch(e => setMessage(e.message));}, []);

  const boardSvg = (() => {
    let body = `<path d="${esc(path)}" fill="#eee"/>`;
    strokes.forEach((d, i) => {
      const m = medians[i];
      const isSel = selected === i;
      body += `<path d="${esc(d)}" fill="${isSel ? colors[i % colors.length] : '#111'}" opacity="${isSel ? 1 : 0.82}" data-stroke="${i}" ${isSel ? 'stroke="#369" stroke-width="4"' : ''}/>`;
      if (m) body += `<path d="${medianPath(m)}" fill="none" stroke="#f5f" stroke-width="5" stroke-linecap="round"/>`
        + m.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="7" fill="#f5f"/>`).join('');
    });
    return `<g transform="translate(0 900) scale(1 -1)">${body}</g>`;
  })();

  const to1024 = (e: React.MouseEvent) => {
    const svg = boardRef.current!;
    const rect = svg.getBoundingClientRect();
    return [
      Math.round((e.clientX - rect.left) / rect.width * 1024 * 10) / 10,
      Math.round((900 - (e.clientY - rect.top) / rect.height * 1024) * 10) / 10,
    ];
  };

  const boardRef = useRef<SVGSVGElement>(null);

  const check = useCallback(async () => {
    if (!strokes.length) return;
    const {measure, rasterize} = await import('@scripts/technical-validation/geometry');
    try {
      const m = measure(strokes, rasterize([path], 1024), medians.map(x => x || []), 1024);
      setMetricsText(`实际 ${strokes.length} 笔 · 合成缺失 ${m.missing_px} / 溢出 ${m.overflow_px} 像素 · 空笔画 ${m.empty_strokes.join('、') || '无'} · 碎片 ${m.fragmented_strokes.join('、') || '无'} · 中线越界 ${m.strokes.filter((s: any) => s.median_points_outside).length} 笔\n几何合格不等于笔顺正确；保存后可在审查页播放核对并验收。`);
    } catch (e: any) { setMetricsText('几何检查失败：' + e.message); }
  }, [strokes, medians, path]);

  useEffect(() => {check();}, [check]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Backspace' || (e.target as HTMLElement)?.closest('input,textarea')) return;
      e.preventDefault();
      const m = medians[selected];
      if (m && m.length) {
        const next = [...medians];
        next[selected] = m.slice(0, -1);
        setMedians(next);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [medians, selected]);

  const save = async () => {
    if (!id) throw Error('请先载入');
    const saved = await api('/api/manual', {id, strokes, medians: medians.map(m => m || []), note});
    setMessage(`已保存 ${saved.char} 的人工记录（${saved.updated_at}）；在审查页以人工路径验收。`);
  };

  return <>
    <h1>逐笔轮廓与中线修复</h1>
    <form onSubmit={e => {e.preventDefault(); load(char.trim()).catch(err => setMessage(err.message));}}>
      <input value={char} onChange={e => setChar(e.target.value)} placeholder="字" style={{width: '5em'}} maxLength={2}/>
      <button>载入</button>
    </form>
    <button onClick={() => id && load(char).catch(e => setMessage(e.message))}>重新采用当前候选</button>
    <button onClick={() => save().catch(e => setMessage(e.message))}>保存人工记录</button>
    <label>备注 <input value={note} onChange={e => setNote(e.target.value)}/></label>
    <span>{message}</span>
    <div style={{display: 'flex', gap: 14, alignItems: 'flex-start', flexWrap: 'wrap'}}>
      <svg ref={boardRef} className="glyph" viewBox="0 0 1024 1024" width={520} height={520}
           onClick={e => {
             const s = (e.target as HTMLElement).closest('[data-stroke]') as HTMLElement | null;
             if (s) { setSelected(Number(s.dataset.stroke)); return; }
             if (!strokes[selected]) return;
             const point = to1024(e);
             const next = [...medians];
             next[selected] = [...(next[selected] || []), point];
             setMedians(next);
           }}
           dangerouslySetInnerHTML={{__html: boardSvg}}/>
      <div style={{minWidth: 380}}>
        <div className="metrics" style={{background: '#fff', border: '1px solid #ddd', borderRadius: 6, padding: 8}}>{metricsText}</div>
        <div className="manual-cards">
          {strokes.map((d, i) => (
            <div key={i} className={'card' + (selected === i ? ' selected' : '')}>
              <div>第 {i + 1} 笔 · 中线 {medians[i] ? medians[i]!.length + ' 点' : '未定义'}{' '}
                <button onClick={() => setSelected(i)}>选中</button>
                <button onClick={() => {const n = [...medians]; n[i] = null; setMedians(n);}}>清空中线</button>
                <button title="删除整笔（轮廓与中线）"
                        onClick={() => {setStrokes(s => s.filter((_, j) => j !== i)); setMedians(m => m.filter((_, j) => j !== i)); setSelected(Math.min(selected, strokes.length - 2));}}>删除该笔</button>
              </div>
              <textarea value={d} title="逐笔轮廓（SVG path，M/Q 指令）"
                        onChange={e => {const n = [...strokes]; n[i] = e.target.value; setStrokes(n);}}/>
              <div className="pts">{medians[i] ? JSON.stringify(medians[i]) : ''}</div>
            </div>
          ))}
          <button onClick={() => {setStrokes(s => [...s, 'M 0 0']); setMedians(m => [...m, null]); setSelected(strokes.length);}}>+ 新增空白笔</button>
        </div>
      </div>
    </div>
  </>;
}
