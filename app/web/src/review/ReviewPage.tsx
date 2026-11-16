import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {api, labels} from '../shared';
import StrokePlayer from './StrokePlayer';
import BridgeEditor from './BridgeEditor';

interface Row {char: string; tier: number; count: number; status: string; review: string; accepted: boolean; reviewable: boolean; reasons: string[]}
interface Candidate {
  char: string; status: string; reasons: string[]; method?: string; error?: string;
  expected_count: number; glyph: {char: string; strokes: string[]; medians: (number[][] | null)[]};
  raw?: string[]; bridges: any[]; order: number[]; reversed: boolean[]; path: string; revision: string;
  geometry?: any; reference?: any; accepted?: boolean;
}

export default function ReviewPage({initialChar}: {initialChar?: string}) {
  const [q, setQ] = useState('');
  const [component, setComponent] = useState('');
  const [status, setStatus] = useState('');
  const [batch, setBatch] = useState('');
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [gscCount, setGscCount] = useState(0);
  const [char, setChar] = useState<string | null>(initialChar || null);
  const [entry, setEntry] = useState<any>(null);
  const [models, setModels] = useState<any>({});
  const [fallbacks, setFallbacks] = useState<any>({});
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [review, setReview] = useState('pending');
  const [accepted, setAccepted] = useState(false);
  const [reviewable, setReviewable] = useState(false);
  const [reviewReason, setReviewReason] = useState('');
  const [message, setMessage] = useState('加载字库…');
  const [busy, setBusy] = useState(false);
  const [played, setPlayed] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  const task = useCallback(async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); } catch (e: any) { setMessage(e.message || String(e)); }
    finally { setBusy(false); }
  }, [busy]);

  const list = useCallback(async () => {
    const params = new URLSearchParams({q, component, status, offset: String(offset)});
    if (batch) params.set('batch', batch);
    const data = await api('/api/catalog?' + params);
    setRows(data.rows); setTotal(data.total); setGscCount(data.gsc_count);
    return data.rows as Row[];
  }, [q, component, status, batch, offset]);

  const load = useCallback(async (next: string) => {
    const data = await api('/api/character?char=' + encodeURIComponent(next));
    setChar(next); setEntry(data.entry); setModels(data.models); setFallbacks(data.fallbacks);
    setCandidate(data.candidate); setReview(data.review); setAccepted(data.accepted); setReviewable(data.reviewable);
    setPlayed(false); setConfirmed(false);
    setReviewReason(data.review === 'automatic_pass' ? '' : (data.reason || ''));
    setMessage(`已加载 ${next}`);
    history.replaceState(null, '', `#/review?char=${next}`);
  }, []);

  const check = useCallback(async (cand: Candidate) => {
    if (cand.status === 'failed') return cand;
    const {measure, rasterize} = await import('@scripts/technical-validation/geometry');
    const original = rasterize([cand.path], 1024);
    const medians = cand.glyph.medians.map(m => m || []);
    const metrics = measure(cand.glyph.strokes, original, medians, 1024);
    let checked = await api<Candidate>('/api/check', {char: cand.char, revision: cand.revision, metrics});
    if ((metrics.missing_px > 2 || metrics.overflow_px > 2) && cand.raw?.length === cand.expected_count && cand.bridges.length) {
      const restored = measure(cand.order.map(i => cand.raw![i]), original, medians, 1024);
      const improved = restored.missing_px <= metrics.missing_px && restored.overflow_px <= metrics.overflow_px
        && restored.missing_px + restored.overflow_px < metrics.missing_px + metrics.overflow_px;
      if (improved && restored.missing_px <= 2 && restored.overflow_px <= 2 && !restored.empty_strokes.length
        && !restored.fragmented_strokes.length && restored.strokes.every((s: any) => !s.median_points_outside)) {
        try { checked = await api<Candidate>('/api/repair', {char: cand.char, revision: cand.revision, metrics: restored}); } catch {}
      }
    }
    return checked;
  }, []);

  const generate = useCallback(async (next: string, force = false) => {
    let c = await api<Candidate>('/api/generate', {char: next, force});
    if (!c.accepted) c = await check(c);
    await load(next);
  }, [check, load]);

  const generateMany = useCallback(async (chars: string[], label: string) => {
    let failures = 0;
    for (const [i, ch] of chars.entries()) {
      try {
        const c = await api<Candidate>('/api/generate', {char: ch});
        if (!c.accepted) await check(c);
      } catch { failures++; }
      setMessage(`${label}：已处理 ${i + 1} / ${chars.length} 字`);
    }
    await list(); await char && load(char);
    setMessage(`${label}已处理 ${chars.length} 字，生成失败 ${failures} 字；合格结果已落盘；异常继续人工审查。`);
  }, [list, load, check, char]);

  useEffect(() => {(async () => {
    const first = await list();
    const target = char || first[0]?.char;
    if (target) await load(target);
  })();}, [list]);

  const canApprove = useMemo(() => {
    const c: any = candidate;
    if (!c?.geometry || !['machine_pass', 'needs_review'].includes(c.status)) return false;
    if (!c.reasons.every((r: string) => r === 'uncertain_stroke_correspondence')) return false;
    if (c.glyph.strokes.length !== c.expected_count || c.glyph.medians.length !== c.expected_count) return false;
    if (!c.glyph.medians.every((m: any) => m?.length >= 2)) return false;
    const g = c.geometry;
    return g.missing_px <= 2 && g.overflow_px <= 2 && !g.empty_strokes.length && !g.fragmented_strokes.length
      && g.strokes.every((s: any) => !s.median_points_outside);
  }, [candidate]);

  const approvalReason = () => {
    if (accepted) return '已验收内容按最终形态冻结；修改修桥后重新生成才会失效。';
    if (!played) return '请先完整播放笔顺。';
    if (!canApprove) return candidate?.status === 'stale' ? '候选已过期，请重新生成。'
      : candidate?.reasons?.length ? '存在未解决的异常：' + candidate.reasons.map(r => labels[r] || r).join('、')
      : '自动检查未全部通过。';
    return '完整播放并勾选确认后可验收。';
  };

  const review_ = async (decision: 'reviewed_pass' | 'needs_review' | 'skipped') => {
    if (!candidate || !char) return;
    await api('/api/review', {
      char, revision: candidate.revision, decision,
      confirmed: played && confirmed,
      reason: reviewReason.trim() || (decision === 'needs_review' ? '人工审查需修复' : ''),
    });
    await load(char);
    setMessage(labels[decision]);
  };

  const navigate = async (delta: number) => {
    const index = rows.findIndex(r => r.char === char);
    let next = index < 0 ? (delta > 0 ? 0 : rows.length - 1) : index + delta;
    if (next >= 0 && next < rows.length) { await load(rows[next].char); return; }
    if (delta < 0 && offset > 0) { setOffset(Math.max(0, offset - 20)); }
    else if (delta > 0 && offset + 20 < total) { setOffset(offset + 20); }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || busy || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]')) return;
      const key = e.key.toLowerCase();
      if (!['j', 'k', 'y', 'n', ' ', 'enter'].includes(key)) return;
      e.preventDefault();
      if (key === 'j' || key === 'k') { task(() => navigate(key === 'j' ? -1 : 1)); return; }
      if (key === 'n') { task(() => review_('needs_review')); return; }
      if (key === ' ' || key === 'y' || key === 'enter') {
        const event = new CustomEvent('songti:play');
        window.dispatchEvent(event);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, rows, char, offset, total]);

  const autoRepair = async () => {
    const c: any = candidate;
    if (!c?.geometry) return;
    const {measure, rasterize} = await import('@scripts/technical-validation/geometry');
    const metrics = measure(c.order.map((i: number) => c.raw[i]), rasterize([c.path], 1024), c.glyph.medians.map((m: any) => m || []), 1024);
    if (metrics.missing_px >= c.geometry.missing_px && metrics.overflow_px >= c.geometry.overflow_px) {
      setMessage(`算法未改动：恢复原生切口后仍缺失 ${metrics.missing_px} / 溢出 ${metrics.overflow_px} 像素，没有改善。`);
      return;
    }
    const repaired = await api('/api/repair', {char: c.char, revision: c.revision, metrics});
    await load(c.char);
    setMessage(`算法补齐完成：缺失 ${c.geometry.missing_px} → ${repaired.geometry.missing_px}，溢出 ${c.geometry.overflow_px} → ${repaired.geometry.overflow_px} 像素；请重新播放验收。`);
  };

  const stateLine = `${canApprove && candidate?.reasons.length ? '待人工确认' : labels[candidate?.status || 'not_generated']} · ${labels[review] || review}${candidate?.reasons.length ? '：' + candidate.reasons.map(r => labels[r] || r).join('、') : ''}`;
  const metricsText = (() => {
    const c = candidate as any;
    if (!c) return '';
    let text = `实际生成 ${c.glyph.strokes.length} / 预期 ${entry?.count} 笔。\n`;
    if (c.geometry) text += `合成缺失 ${c.geometry.missing_px} / 溢出 ${c.geometry.overflow_px} 像素；空笔画 ${c.geometry.empty_strokes.length}，碎片笔画 ${c.geometry.fragmented_strokes.length}。\n本轮试运行按缺失、溢出各不超过 2 像素筛查，仍需逐笔播放验收。`;
    else text += '尚未完成几何检查';
    if (Number.isInteger(c.reference?.attempts)) text += `\n中线辅助记录：已搜索 ${c.reference.attempts} 个补桥／删桥方案；${c.reference.resolved === false ? '未找到可靠方案，原切分已保留。' : '笔数一致不代表逐笔形状正确。'}`;
    return text;
  })();

  const treeText = (() => {
    if (!entry || !char) return '';
    const lines: string[] = [];
    const walk = (ch: string, indent = '', chain: string[] = []) => {
      if (chain.includes(ch)) return;
      const g = models[ch]?.glyph;
      if (!g) return;
      lines.push(indent + ch + ' · ' + g.type + (g.operator ? ' ' + g.operator : ''));
      for (const child of g.operandList || (g.source && [g.source]) || []) walk(child, indent + '  ', [...chain, ch]);
    };
    walk(char);
    return lines.join('\n') + '\n\n字库 SHA-256：' + (candidate ? ((candidate as any).source?.catalog?.sha256 || '见目录快照') : '')
      + '\n地区回退：' + Object.keys(fallbacks).join('、')
      + ((candidate as any)?.reference?.role === 'correspondence' ? '\n笔画对应参考：makemeahanzi medians\n参考 SHA-256：' + (candidate as any).reference.sha256 : '');
  })();

  const download = () => {
    if (!candidate) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(candidate.glyph)], {type: 'application/json'}));
    const a = document.createElement('a');
    a.href = url; a.download = char + '.json'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const tileClass = (row: Row) => row.accepted
    ? (row.review === 'reviewed_pass' ? 't-human' : 't-auto')
    : row.status === 'machine_pass' ? 't-machine'
    : row.status === 'needs_review' || row.review === 'needs_review' ? 't-review'
    : row.status === 'stale' ? 't-stale'
    : row.status === 'failed' ? 't-failed'
    : 't-new';

  useEffect(() => {
    let ro: ResizeObserver | null = null, stopped = false;
    const attach = () => {
      if (stopped) return;
      const a = document.getElementById('review-panel'), b = document.getElementById('order-panel');
      if (!a || !b) { requestAnimationFrame(attach); return; }
      const sync = () => {
        if (a.style.height && a.style.height === b.style.height) return;  // 已收敛
        a.style.height = b.style.height = '';
        const h = Math.max(a.offsetHeight, b.offsetHeight);
        a.style.height = b.style.height = h + 'px';
      };
      sync();
      ro = new ResizeObserver(sync);
      ro.observe(a); ro.observe(b);
    };
    attach();
    return () => {stopped = true; ro?.disconnect();};
  }, [char, candidate?.revision]);

  return <>
    <div className="queuebar">
    <form onSubmit={e => {e.preventDefault(); setOffset(0); task(list);}}>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder="查找单字" maxLength={20}/>
      <input value={component} onChange={e => setComponent(e.target.value)} placeholder="包含部件，如 必" maxLength={4}/>
      <select value={status} onChange={e => setStatus(e.target.value)} aria-label="自动状态">
        <option value="">全部状态</option>
        <option value="not_generated">尚未生成</option>
        <option value="machine_pass">检查通过</option>
        <option value="needs_review">需要修复</option>
        <option value="reviewable">待效果确认</option>
        <option value="failed">生成失败</option>
        <option value="stale">需要重新生成</option>
      </select>
      <select value={batch} onChange={e => setBatch(e.target.value)} aria-label="回归组">
        <option value="">目标字集</option>
        <option value="bi31">必部件回归 31 字</option>
      </select>
      <button disabled={busy}>查询</button>
    </form>
    <div className="queue-side">
      <div className="charlist">
        {rows.map(row => (
          <button key={row.char} className={tileClass(row)} aria-current={row.char === char}
                  title={`${row.char} · ${row.count} 笔 · ${row.accepted ? (labels[row.review] || row.review) : (labels[row.status] || row.status)}${!row.accepted && row.review !== 'pending' ? ' · ' + (labels[row.review] || row.review) : ''}`}
                  onClick={() => task(() => load(row.char))}>
            {row.char}
          </button>
        ))}
      </div>
      <div className="queue-meta">
        <span>{batch === 'bi31' ? '必部件回归 31 字' : `GSC ${gscCount} 字`} · 当前筛选 {total} 字</span>
        <button disabled={busy || offset === 0} onClick={() => setOffset(Math.max(0, offset - 20))}>上一页</button>
        <button disabled={busy || offset + 20 >= total} onClick={() => setOffset(offset + 20)}>下一页</button>
        <span className="legend">
          <i className="t-human"/>人工验收 <i className="t-auto"/>自动验收 <i className="t-machine"/>检查通过 <i className="t-review"/>需修复 <i className="t-stale"/>过期 <i className="t-failed"/>失败 <i className="t-new"/>未生成
        </span>
      </div>
    </div>
    </div>
    <p>快捷键：j 上一个字 · k 下一个字 · Space 播放完整笔顺 · Enter／y 验收通过（需先完整播放）· n 需要修复 · 输入时不触发</p>
    <p id="message" role="status">{message}</p>
    <main className="review">
      <div className="col" id="col-player">
      <section id="player-panel">
        <h2>{char ? `${char} · ${entry?.count} 笔 · ${entry?.tier ? 'GSC ' + entry.tier + ' 级' : '扩展回归字'}` : '选择目标字'}</h2>
        <StrokePlayer candidate={candidate} onPlayed={ok => {setPlayed(ok); setConfirmed(ok);}}
                      disabled={busy} listenPlay onAutoRepair={() => task(autoRepair)}/>
        <button disabled={busy || !char} onClick={() => char && task(() => generate(char))}>自动生成当前字</button>
        <button disabled={busy} onClick={() => task(() => generateMany([...'一二三八人入儿小国建'], '首批 10 字'))}>生成首批 10 字</button>
        <button disabled={busy || !rows.length} onClick={() => task(() => generateMany(rows.filter(r => !r.accepted).map(r => r.char), `当前页（跳过 ${rows.filter(r => r.accepted).length} 个已验收字）`))}>自动生成当前页</button>
        <p className="metrics">{metricsText}</p>
      </section>
      <section id="review-panel">
        <h3>笔顺与审查</h3>
        <p>{stateLine}</p>
        <ol className="seq">
          {entry?.sequence.map(([feature, source, index]: any, i: number) => (
            <li key={i}>{feature} · 来源 {source} 第 {index + 1} 笔</li>
          ))}
        </ol>
        <label><input type="checkbox" checked={confirmed} disabled={!played}
                      onChange={e => setConfirmed(e.target.checked)}/>已逐笔查看并确认完整播放效果</label>
        <button disabled={busy || !confirmed || !canApprove || accepted} title={approvalReason()}
                onClick={() => task(() => review_('reviewed_pass'))}>验收通过</button>
        <p role="status">{approvalReason()}</p>
        <label>修复／跳过原因 <input value={reviewReason} maxLength={2000}
                                    onChange={e => setReviewReason(e.target.value)}/></label>
        <button disabled={busy} onClick={() => task(() => review_('needs_review'))}>需要修复</button>
        <button disabled={busy} onClick={() => task(() => review_('skipped'))}>跳过</button>
        <button disabled={busy || !['reviewed_pass', 'automatic_pass'].includes(review)} onClick={download}>导出已审 JSON</button>
        <details><summary>部件树与数据来源</summary><pre className="metrics">{treeText}</pre></details>
      </section>
      </div>
      {candidate?.path && char ? <BridgeEditor char={char} onSaved={() => task(() => generate(char, true))}/> : null}
    </main>
  </>;
}
