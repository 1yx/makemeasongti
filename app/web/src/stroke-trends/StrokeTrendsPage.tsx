import React, {useEffect, useMemo, useRef, useState} from 'react';
import {api} from '../shared';

// 笔名走势（#/stroke-trends?name=横折钩）：每个笔名下，已验收字里的每一笔按走势签名自动归成类（服务端读离线生成的索引，app/lib/stroke-trends-index.mjs；
// 签名的算法在 app/lib/stroke-trends.mjs）。类按笔数排、全部列出；每类最多 10 个不同字的样例，链到审查页与中线画板的同一笔；
// 含手画标准（data/hand-medians，按字 + 笔号查表）的类带「保存」标记，含画板上记过「看过，没问题」的笔带「看过」标记（走势变了的记录不算，标成需重看）；
// 抽审的样例只取人工确认过的字的笔：类里只列这些笔（算笔数、当样例），一条都没有、又没有记录的类整个不列（等字确认，只在笔名头上计数）；
// 笔名头上写看过几类、保存几类，给「下一个没看过的样例」的链接（OpenSpec folded-stroke-median-sampling）。
// 合并模式里可以把同一笔名下的几个类并成一组（写 stroke-trends/merges.json），合并组可以拆开。
// 页面只读索引：索引缺失或规则指纹过期时只显示提示与生成命令。走势表只展示，不驱动中线算法。

interface Example {char: string; stroke: number; review: string; lab: string}
interface Cls {key: string; sig: string; merged: boolean; groupId: string | null; count: number; share: number; examples: Example[]; marked: string[]; looked: string[]; stale: string[]; blocked: string[]; covered: boolean; pending: boolean}
interface StrokeName {name: string; total: number; sampleable: number; hiddenClasses: number; hiddenStrokes: number; shownClassCount: number; failed: {char: string; stroke: number; reason: string}[]; classCount: number; markedCount: number; lookedCount: number; coveredCount: number; allCovered: boolean; pendingCount: number; blockedCount: number; next: {char: string; stroke: number; sig: string; lab: string} | null; classes: Cls[]}
interface Trends {
  stale: boolean; reason?: string; command?: string;
  rules?: string; at?: string; partial?: boolean; chars?: number | null; strokes?: number | null; mergedGroups?: number; names?: StrokeName[];
}

const pct = (share: number) => (share * 100).toFixed(share < 0.1 ? 1 : 0) + '%';
const nameFromHash = () => new URLSearchParams(location.hash.split('?')[1] || '').get('name');

// 一类走势的小图：每条腿从中点朝它的方向画一个箭头；曲线腿的起笔实线、收笔虚线；钩是红色的短箭头
function TrendIcon({sig}: {sig: string}) {
  const html = useMemo(() => {
    const line = (x1: number, y1: number, x2: number, y2: number, color: string, dashed: boolean) =>
      `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="3"${dashed ? ' stroke-dasharray="4 3"' : ''} marker-end="url(#trend-arrow-${color.slice(1)})"/>`;
    const arrows: string[] = [];
    for (const token of sig.split(' > ')) {
      const one = /^-?\d+$/.exec(token), two = /^(-?\d+)~(-?\d+)$/.exec(token);
      const dirs = one ? [+token] : two ? [+two[1], +two[2]] : token === '钩' ? [125] : [];
      dirs.forEach((d, i) => {
        const r = d * Math.PI / 180;
        arrows.push(line(32, 24, 32 + 22 * Math.cos(r), 24 - 22 * Math.sin(r), token === '钩' ? '#c62828' : i ? '#888888' : '#222222', i > 0));
      });
    }
    const marker = (color: string) => `<marker id="trend-arrow-${color.slice(1)}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="3.4" markerHeight="3.4" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 Z" fill="${color}"/></marker>`;
    return `<defs>${marker('#222222')}${marker('#888888')}${marker('#c62828')}</defs>${arrows.join('')}`;
  }, [sig]);
  return <svg className="trend-icon" viewBox="0 0 64 64" aria-hidden="true" dangerouslySetInnerHTML={{__html: html}}/>;
}

export default function StrokeTrendsPage({initialParams}: {initialParams: URLSearchParams}) {
  const [data, setData] = useState<Trends | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState<string | null>(initialParams.get('name'));
  const [mergeMode, setMergeMode] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('加载…');
  const nameRef = useRef<string | null>(name);
  nameRef.current = name;

  useEffect(() => {
    let cancelled = false;
    api<Trends>('/api/stroke-trends').then(d => { if (!cancelled) { setData(d); setMessage(''); } })
      .catch(e => { if (!cancelled) { setError(e.message); setMessage(''); } });
    // 地址栏里的笔名变了（切回这个页签、前进后退）就跟着切
    const onChange = () => { const n = nameFromHash(); if (n && n !== nameRef.current) { setName(n); setPicked([]); } };
    window.addEventListener('hashchange', onChange);
    return () => { cancelled = true; window.removeEventListener('hashchange', onChange); };
  }, []);

  const current = data?.names?.find(n => n.name === name) ?? null;
  const select = (n: string) => { setName(n); setPicked([]); location.hash = `#/stroke-trends?name=${encodeURIComponent(n)}`; };
  const toggle = (key: string) => setPicked(keys => keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key]);

  const merge = async () => {
    if (!name || picked.length < 2) return;
    setBusy(true); setMessage(`合并「${name}」的 ${picked.length} 个类…`);
    try { setData(await api<Trends>('/api/stroke-trends/merge', {name, keys: picked})); setPicked([]); setMessage('已合并'); }
    catch (e: any) { setMessage(`合并失败：${e.message}`); }
    finally { setBusy(false); }
  };
  const unmerge = async (id: string) => {
    if (!confirm(`拆开合并组 ${id}？它的笔回到各自的自动类。`)) return;
    setBusy(true); setMessage(`拆开 ${id}…`);
    try { setData(await api<Trends>('/api/stroke-trends/unmerge', {id})); setMessage('已拆开'); }
    catch (e: any) { setMessage(`拆开失败：${e.message}`); }
    finally { setBusy(false); }
  };

  if (error) return <p className="approval-reason" data-stale>走势表加载失败：{error}</p>;
  if (!data) return <p id="message" role="status">{message}</p>;
  if (data.stale) return <div className="approval-reason" data-stale>走势索引不可用：{data.reason}。在仓库根目录运行
    <pre className="metrics">{data.command}</pre>生成后再打开这一页。</div>;

  const failed = current?.failed ?? [];
  return <div className="trends" data-trends data-name={current?.name ?? ''}>
    <aside className="names">
      {data.names!.map(n => <button key={n.name} onClick={() => select(n.name)} aria-current={n.name === current?.name ? 'true' : undefined}
                                    title={`${n.name}：人工确认过的字里共 ${n.sampleable} 笔，${n.shownClassCount} 类${n.hiddenClasses ? `，另有 ${n.hiddenClasses} 类、${n.hiddenStrokes} 笔等字确认` : ''}，看过 ${n.lookedCount} 类、保存 ${n.markedCount} 类${n.allCovered ? '（能抽的类都有记录）' : ''}`}>
        <span>{n.name}{n.lookedCount > 0 && <span className="mark looked" title="看过、没问题的类">☆{n.lookedCount}</span>}{n.markedCount > 0 && <span className="mark" title="有手画标准的类">★{n.markedCount}</span>}</span>
        <small>{n.sampleable} 笔 · {n.shownClassCount} 类{n.hiddenClasses ? ` · ${n.hiddenClasses} 类等字确认` : ""}</small>
      </button>)}
    </aside>
    <section>
      <h2 style={{fontSize: 20, margin: '0 0 6px'}}>笔名走势</h2>
      <p className="queue-meta">规则 <code>{data.rules}</code> · 生成于 {new Date(data.at ?? '').toLocaleString('zh-CN', {hour12: false})} · {data.chars} 字 {data.strokes} 笔 · 合并组 {data.mergedGroups}
        {data.partial && <span className="approval-reason" style={{display: 'inline-block', margin: '0 0 0 8px', minHeight: 0}}>这个索引只含 {data.chars} 个字（用 --chars 生成的），不是全部已验收字</span>}</p>
      {!current && <p>点左边一个笔名。</p>}
      {current && <>
        <h3 style={{fontSize: 18, margin: '8px 0'}}>
          {current.name} <small style={{fontWeight: 400, color: '#555'}}>人工确认过的字里共 {current.sampleable} 笔 · {current.shownClassCount} 类 · {current.markedCount} 类带手画标准 · 看过 {current.lookedCount} 类{current.pendingCount ? ` · ${current.pendingCount} 类等字确认` : ''}{current.hiddenClasses ? ` · 另有 ${current.hiddenClasses} 类、${current.hiddenStrokes} 笔的字没有人工确认，不列` : ''}{failed.length ? ` · 算不出新中线 ${failed.length} 笔` : ''}</small>
        </h3>
        {current.next
          ? <p className="queue-meta" data-next>抽审：<a href={current.next.lab} title={`没有记录的最少见的一类「${current.next.sig}」里码点最小的样例`}>下一个没看过的样例：{current.next.char}{current.next.stroke}</a></p>
          : current.pendingCount > 0
            ? <p className="queue-meta" data-next="pending">抽审：能抽的类都有看过或保存的记录了，还有 {current.pendingCount} 类只有字没有人工确认的笔，等字确认后再看</p>
            : <p className="queue-meta" data-next="done">抽审：这个笔名的每个类都有看过或保存的记录了</p>};
        <div className="tools">
          <label><input type="checkbox" checked={mergeMode} onChange={e => { setMergeMode(e.target.checked); setPicked([]); }}/> 合并模式</label>
          {mergeMode && <button disabled={busy || picked.length < 2} onClick={merge}>合并选中的 {picked.length} 个类</button>}
          {mergeMode && picked.length < 2 && <span className="hint">勾选同一笔名下的两个以上的类</span>}
          <span id="message" role="status">{message}</span>
        </div>
        <table className="trends-table">
          <thead><tr>{mergeMode && <th></th>}<th>走势</th><th>笔数</th><th>占比</th><th>标准／看过</th><th>样例</th><th></th></tr></thead>
          <tbody>
            {current.classes.map(c => <tr key={c.key} data-class={c.key} data-count={c.count} className={c.merged ? 'merged' : ''}>
              {mergeMode && <td><input type="checkbox" aria-label={`选 ${c.sig}`} checked={picked.includes(c.key)} onChange={() => toggle(c.key)}/></td>}
              <td className="sig">{c.sig.split(' ｜ ').map(s => <TrendIcon key={s} sig={s}/>)} <code>{c.sig}</code>
                {c.merged && <span className="tag">合并组 {c.groupId}</span>}{c.count === 0 && <span className="tag" title="这一类只有字没有人工确认的笔（留着的是保存或看过的记录），等字确认后再抽">等字确认</span>}</td>
              <td>{c.count}</td>
              <td>{pct(c.share)}</td>
              <td>{c.marked.map(m => <span className="mark" key={'s' + m} title="这一类里有你手画过的标准">{m}</span>)}$
                {c.looked.map(m => <span className="mark looked" key={'l' + m} title="这一笔的自动中线在画板上记过「看过，没问题」">{m}</span>)}
                {c.stale.map(m => <span className="mark stale" key={'t' + m} title="看过之后规则改了，这一笔的走势变了，需重看">{m}？</span>)}</td>
              <td>{c.examples.map(e => <span className="example" key={`${e.char}${e.stroke}`}>{e.char}{e.stroke} <a href={e.review}>审查</a> <a href={e.lab}>画板</a></span>)}</td>
              <td>{c.merged && <button className="danger" disabled={busy} onClick={() => unmerge(c.groupId!)}>拆开</button>}</td>
            </tr>)}
          </tbody>
        </table>
        <p className="hint" style={{fontSize: 14, color: '#666'}}>
          签名：每条腿一节，用「&gt;」连起来。数字是中线前进的方向（度，横 0、竖 -90、撇 -120 前后、捺 -45 前后、提 30 前后）；「起~收」是曲线腿起笔与收笔的方向；「钩」是末端的钩。
          小图里实线箭头是起笔方向、虚线是收笔方向。
        </p>
        {failed.length > 0 && <details><summary>算不出新中线的笔 {failed.length} 笔</summary>
          <ul>{failed.slice(0, 40).map(f => <li key={`${f.char}${f.stroke}`}>{f.char} 第 {f.stroke} 笔：{f.reason} <a href={`#/review?char=${encodeURIComponent(f.char)}&stroke=${f.stroke}`}>审查</a></li>)}</ul>
          {failed.length > 40 && <p>…还有 {failed.length - 40} 笔</p>}
        </details>}
      </>}
    </section>
  </div>;
}
