import React, {useEffect, useRef, useState} from 'react';
import {api} from '../shared';

// 笔名走势（#/stroke-trends?name=横折钩）：每个笔名下，已验收字里的每一笔按走势签名自动归成类（服务端读离线生成的索引，app/lib/stroke-trends-index.mjs；
// 签名的算法在 app/lib/stroke-trends.mjs）。类按笔数排、全部列出；每类最多 10 个不同字的样例，链到审查页与中线画板的同一笔；
// 含手画标准（data/hand-medians，按字 + 笔号查表）的类带「保存」标记，含画板上记过「看过，没问题」的笔带「看过」标记（走势变了的记录不算，标成需重看）；
// 抽审的样例只取人工确认过的字的笔：类里只列这些笔（算笔数、当样例），一条都没有、又没有记录的类整个不列（等字确认，只在笔名头上计数）；
// 笔名头上写看过几类、保存几类，给「下一个没看过的样例」的链接（OpenSpec folded-stroke-median-sampling）。
// 合并模式里可以把同一笔名下的几个类并成一组（写 stroke-trends/merges.json），合并组可以拆开。
// 页面只读索引：索引缺失或规则指纹过期时只显示提示与生成命令。走势表只展示，不驱动中线算法。

interface Example {char: string; stroke: number; review: string; lab: string}
interface Cls {key: string; sig: string; merged: boolean; groupId: string | null; count: number; share: number; examples: Example[]; marked: string[]; outerMarked?: string[]; looked: string[]; stale: string[]; blocked: string[]; covered: boolean; pending: boolean}
interface StrokeName {name: string; total: number; sampleable: number; hiddenClasses: number; hiddenStrokes: number; shownClassCount: number; failed: {char: string; stroke: number; reason: string}[]; classCount: number; markedCount: number; outerMarkedCount?: number; lookedCount: number; coveredCount: number; allCovered: boolean; pendingCount: number; blockedCount: number; next: {char: string; stroke: number; sig: string; lab: string} | null; classes: Cls[]}
interface Trends {
  stale: boolean; reason?: string; command?: string;
  rules?: string; at?: string; partial?: boolean; chars?: number | null; strokes?: number | null; mergedGroups?: number; names?: StrokeName[];
}

const pct = (share: number) => (share * 100).toFixed(share < 0.1 ? 1 : 0) + '%';
const nameFromHash = () => new URLSearchParams(location.hash.split('?')[1] || '').get('name');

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
  const nextOuterClass = current?.classes.find(c => !(c.outerMarked?.length) && c.examples.length > 0) ?? null;
  const nextOuterName = data.names?.find(n => n.name !== current?.name && n.classes.some(c => !(c.outerMarked?.length) && c.examples.length > 0)) ?? null;
  return <div className="trends" data-trends data-name={current?.name ?? ''}>
    <aside className="names">
      {data.names!.map(n => <button key={n.name} onClick={() => select(n.name)} aria-current={n.name === current?.name ? 'true' : undefined}
                                    title={`${n.name}：人工确认过的字里共 ${n.sampleable} 笔，${n.shownClassCount} 类${n.hiddenClasses ? `，另有 ${n.hiddenClasses} 类、${n.hiddenStrokes} 笔等字确认` : ''}，看过 ${n.lookedCount} 类、保存 ${n.markedCount} 类${(n.outerMarkedCount ?? 0) > 0 ? `、外缘 ${n.outerMarkedCount} 类` : ''}${n.allCovered ? '（可抽样的笔均已覆盖）' : ''}`}>
        <span>{n.name}{n.lookedCount > 0 && <span className="mark looked" title="看过、没问题的类">☆{n.lookedCount}</span>}{n.markedCount > 0 && <span className="mark" title="有手画标准的类">★{n.markedCount}</span>}{(n.outerMarkedCount ?? 0) > 0 && <span className="outer-mark" title="有手画外缘的类">外{n.outerMarkedCount}</span>}</span>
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
          {current.name} <small style={{fontWeight: 400, color: '#555'}}>人工确认过的字里共 {current.sampleable} 笔 · {current.shownClassCount} 类 · {current.markedCount} 类带手画标准 · 看过 {current.lookedCount} 类{(current.outerMarkedCount ?? 0) > 0 ? ` · 外缘 ${current.outerMarkedCount} 类` : ''}{current.pendingCount ? ` · ${current.pendingCount} 类等字确认` : ''}{current.hiddenClasses ? ` · 另有 ${current.hiddenClasses} 类、${current.hiddenStrokes} 笔的字没有人工确认，不列` : ''}{failed.length ? ` · 算不出新中线 ${failed.length} 笔` : ''}</small>
        </h3>
        {current.next
          ? <p className="queue-meta" data-next>抽审：<a href={current.next.lab} title={'优先抽未取样的结构，再取离同结构已看样例最远的一笔'}>下一个没看过的样例：{current.next.char}{current.next.stroke}</a></p>
          : current.pendingCount > 0
            ? <p className="queue-meta" data-next="pending">抽审：可抽样的笔均已覆盖，还有 {current.pendingCount} 类只有字没有人工确认的笔，等字确认后再看</p>
            : <p className="queue-meta" data-next="done">抽审：这个笔名的可抽样的笔均在同结构已看样例的 5% 距离以内</p>}
        <p className="queue-meta" data-next-outer>外缘：已画 {current.outerMarkedCount ?? 0} / {current.shownClassCount} 类
          {nextOuterClass
            ? <> · <a href={`${nextOuterClass.examples[0].lab}&mode=outer`}>下一个未画外缘的类：{nextOuterClass.examples[0].char}{nextOuterClass.examples[0].stroke}（{nextOuterClass.sig}）</a></>
            : current.shownClassCount > 0
              ? <> · 这个笔名的类均已画外缘{nextOuterName ? <> · <a href={`#/stroke-trends?name=${encodeURIComponent(nextOuterName.name)}`}>下一个笔名：{nextOuterName.name}</a></> : null}</>
              : null}</p>
        <div className="tools">
          <label><input type="checkbox" checked={mergeMode} onChange={e => { setMergeMode(e.target.checked); setPicked([]); }}/> 合并模式</label>
          {mergeMode && <button disabled={busy || picked.length < 2} onClick={merge}>合并选中的 {picked.length} 个类</button>}
          {mergeMode && picked.length < 2 && <span className="hint">勾选同一笔名下的两个以上的类</span>}
          <span id="message" role="status">{message}</span>
        </div>
        <table className="trends-table">
          <thead><tr>{mergeMode && <th></th>}<th>结构</th><th>笔数</th><th>占比</th><th>标准／看过</th><th>样例</th><th></th></tr></thead>
          <tbody>
            {current.classes.map(c => <tr key={c.key} data-class={c.key} data-count={c.count} className={c.merged ? 'merged' : ''}>
              {mergeMode && <td><input type="checkbox" aria-label={`选 ${c.sig}`} checked={picked.includes(c.key)} onChange={() => toggle(c.key)}/></td>}
              <td className="sig"><code>{c.sig}</code>
                {c.merged && <span className="tag">合并组 {c.groupId}</span>}{c.count === 0 && <span className="tag" title="这一类只有字没有人工确认的笔（留着的是保存或看过的记录），等字确认后再抽">等字确认</span>}</td>
              <td>{c.count}</td>
              <td>{pct(c.share)}</td>
              <td>{c.marked.map(m => <span className="mark" key={'s' + m} title="这一类里有你手画过的标准">{m}</span>)}
                {c.looked.map(m => <span className="mark looked" key={'l' + m} title="这一笔的自动中线在画板上记过「看过，没问题」">{m}</span>)}
                {c.stale.map(m => <span className="mark stale" key={'t' + m} title="看过之后规则改了，这一笔的走势变了，需重看">{m}？</span>)}
                {(c.outerMarked ?? []).map(m => <span className="outer-mark" key={'o' + m} title="这一笔有你手画的外缘">外:{m}</span>)}</td>
              <td>{c.examples.map(e => <span className="example" key={`${e.char}${e.stroke}`}>{e.char}{e.stroke} <a href={e.review}>审查</a> <a href={e.lab}>画板</a> <a href={`${e.lab}&mode=outer`}>外缘</a></span>)}</td>
              <td>{c.merged && <button className="danger" disabled={busy} onClick={() => unmerge(c.groupId!)}>拆开</button>}</td>
            </tr>)}
          </tbody>
        </table>
        <p className="hint" style={{fontSize: 14, color: '#666'}}>
          每节是一条直腿、曲腿或末端钩。每笔沿中线取 25 点，按笔长归一；类内平均点距超过笔长 5% 时继续取样。
          横的单腿「直」类另按轮廓拆成「常规横」（等宽，收笔带鳞）与「类似提」（起粗收细、宽度沿笔单调收窄：马、子、孔 一族部件里写成提的横）。
        </p>
        {failed.length > 0 && <details><summary>算不出新中线的笔 {failed.length} 笔</summary>
          <ul>{failed.slice(0, 40).map(f => <li key={`${f.char}${f.stroke}`}>{f.char} 第 {f.stroke} 笔：{f.reason} <a href={`#/review?char=${encodeURIComponent(f.char)}&stroke=${f.stroke}`}>审查</a></li>)}</ul>
          {failed.length > 40 && <p>…还有 {failed.length - 40} 笔</p>}
        </details>}
      </>}
    </section>
  </div>;
}
