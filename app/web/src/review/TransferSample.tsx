import React, {useEffect, useState} from 'react';
import {api} from '../shared';
import StrokePlayer from './StrokePlayer';

type Decision = 'pass' | 'needs_repair';
type Review = {decision: Decision; note: string};
interface Sample {
  char: string; source: string; slot: number; component: string; componentName?: string; stroke_numbers: number[];
  strokes: string[]; medians: number[][][]; revision: string; path: string; review: Review | null;
}
const labels = {pass: '局部通过', needs_repair: '局部需修复'};
const route = (char: string, round: string) => '#/review?' + new URLSearchParams({operator: '⿰', char, round, page: '1'});

export default function TransferSample({initialChar, round}: {initialChar: string | null; round: string}) {
  const [rows,setRows] = useState<Sample[]>([]);
  const [char,setChar] = useState(initialChar);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [played,setPlayed] = useState(false);
  const [note,setNote] = useState('');
  useEffect(() => {
    let active = true;
    api<Sample[]>('/api/transfer-sample?round=' + round).then(data => {
      if (!active) return;
      setRows(data);
      const target = data.find(row => row.char === initialChar) || data.find(row => !row.review) || data[0];
      setChar(target.char);
      setNote(target.review?.note || '');
      setPlayed(false);
      history.replaceState(null,'',route(target.char, round));
    }).catch(e => {if (active) setError(e.message);});
    return () => {active = false;};
  }, [initialChar, round]);

  const index = rows.findIndex(row => row.char === char);
  const row = rows[index];
  function select(next: Sample) {
    if (busy || !next || next.char === char) return;
    setChar(next.char); setNote(next.review?.note || ''); setPlayed(false); setError('');
    history.replaceState(null,'',route(next.char, round));
  }
  async function save(decision: Decision) {
    if (!row || busy || (decision === 'pass' && !played)) return;
    setBusy(true); setError('');
    try {
      const review = await api<Review>('/api/transfer-sample',{char,revision:row.revision,decision,note});
      setRows(current => current.map(item => item.char === char ? {...item,review} : item));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (busy || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey ||
        (e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]')) return;
      const key = e.key.toLowerCase();
      if (key === 'enter' && (e.target as HTMLElement)?.closest('button,a')) return;
      if (!['j','k','y','n','enter'].includes(key)) return;
      e.preventDefault();
      if (key === 'j' || key === 'k') select(rows[index + (key === 'j' ? -1 : 1)]);
      else void save(key === 'n' ? 'needs_repair' : 'pass');
    };
    document.addEventListener('keydown',handle);
    return () => document.removeEventListener('keydown',handle);
  });
  return <main>
    <h2>左右结构 · 第 {round} 轮局部抽查</h2>
    <a href={'#/review?operator=%E2%BF%B0&round=' + (round === '1' ? '2' : '1')}>查看第 {round === '1' ? '2' : '1'} 轮</a>
    {error && <p role="alert">{error}</p>}
    {!row ? <p>{error ? '无法加载抽查队列' : '正在加载局部候选…'}</p> : <>
      <div className="charlist">{rows.map(item => <button key={item.char} disabled={busy}
        aria-current={char===item.char} title={item.review ? labels[item.review.decision] : '待抽查'}
        className={!item.review ? 't-new' : item.review.decision==='pass' ? 't-human' : 't-review'}
        onClick={() => select(item)}>{item.char}</button>)}</div>
      <p>已记录 {rows.filter(item => item.review).length} / {rows.length} 字 · j 上一个 · k 下一个</p>
      <h3>{char} · {row.slot===0 ? '左' : '右'}侧「{row.componentName || row.component}」 · 来源「{row.source}」</h3>
      <p>请核对第 {row.stroke_numbers.join('、')} 笔的轮廓、接点和播放方向。</p>
      <StrokePlayer key={row.revision} componentOnly candidate={{revision:row.revision,path:row.path,glyph:row}} onPlayed={setPlayed}/>
      <p><label>抽查备注 <input value={note} disabled={busy} maxLength={2000} onChange={e=>setNote(e.target.value)} placeholder="例如：第 3 笔起点错接"/></label></p>
      <button disabled={busy||!played} onClick={()=>save('pass')}>局部通过</button>
      <button disabled={busy} onClick={()=>save('needs_repair')}>局部需修复</button>
      <span role="status">{busy ? '保存中…' : row.review ? '已保存 · '+labels[row.review.decision] : '待抽查'}</span>
      <p>完整播放后可按 y 或 Enter 通过，按 n 标记修复。</p>
      <a href={'#/review?char='+encodeURIComponent(row.char)}>打开「{row.char}」整字修桥</a>
    </>}
  </main>;
}
