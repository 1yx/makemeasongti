import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {api, labels, priorNote} from '../shared';
import StrokePlayer from './StrokePlayer';
import BridgeEditor from './BridgeEditor';
import {automaticRepairBody} from '@scripts/technical-validation/automatic-repair';
import {submissionReason, describePrevious, createLoadSequencer} from './feedback.js';

interface Row {char: string; tier: number; count: number; status: string; review: string; accepted: boolean; confirmed: boolean; reviewable: boolean; reasons: string[]}
interface Candidate {
  char: string; status: string; reasons: string[]; method?: string; error?: string;
  expected_count: number; glyph: {char: string; strokes: string[]; medians: (number[][] | null)[]};
  deep_recovery?: boolean; raster_verify_tails?: boolean; raw?: string[]; bridges: any[]; order: number[]; reversed: boolean[]; path: string; revision: string;
  automatic_review?: {prior?:import('../shared').PriorReview|null;criterion?:string;revision?:string|null;glyph_sha256?:string;suspect_strokes:number[];stroke_checks?:{stroke:number;rule:string;detail:string;confidence?:string}[];crossing?:{horizontal:number;vertical:number}|null;blocking:string[];missing_evidence:string[];requires_review:boolean;verdict:string}; geometry?: any; reference?: any; accepted?: boolean; skipped?: string;
  // 区域鼓包见证（中线解释不了自己那笔的区域）：候选存判定结果，页面叠加用的带与热区由服务端读取时从缓存的剖面附上
  stroke_witness?: ({bulges:{leg:number;s:number;side:string;h:number;base:number;area:number}[];short:{leg:number;reason:string}[]}|{insufficient:string}|null)[];
  witness_bands?: ({outer:number[];inner:number[];hot:number[][]}|null)[];
  // 中线按轮廓量的按需刷新（OpenSpec recompute-medians-from-outline D21）：kept＝上次加载判为保留（原因）
  median_refresh?: {version?:string; rules?:string; kept?:string; strokes?:number[]; pending_review?:string; flags_reset?:number[]};
}

// playerOnly：快速审查页（#/quick-review）——页面头部、队列、快捷键都与审查页相同，main.review 里只留 #player-panel。
export default function ReviewPage({initialChar, initialParams, playerOnly = false, routeName = 'review'}: {initialChar?: string; initialParams: URLSearchParams; playerOnly?: boolean; routeName?: string}) {
  const [q, setQ] = useState(initialParams.get('q') || '');
  const [status, setStatus] = useState(initialParams.get('status') || '');
  const queueOf = (params: URLSearchParams) => ({
    sampleQueue: params.get('operator') === '⿰' && !params.has('component') && !params.has('charList'),
    charList: params.get('charList') || '',
    position: (() => {
      const operator = params.get('operator'), component = params.get('component');
      const source = params.get('source') || initialChar, slot = params.get('slot');
      return operator && component && source && slot !== null && /^[0-2]$/.test(slot) ? {operator, component, source, slot: Number(slot)} : null;
    })(),
    offset: (() => {
      const page = Number(params.get('page'));
      return Number.isSafeInteger(page) && page > 0 && page <= Math.floor(Number.MAX_SAFE_INTEGER / 20) ? (page - 1) * 20 : 0;
    })(),
  });
  const [sampleQueue, setSampleQueue] = useState(() => queueOf(initialParams).sampleQueue);
  const [charList, setCharList] = useState(() => queueOf(initialParams).charList);
  const [position, setPosition] = useState(() => queueOf(initialParams).position);
  const [offset, setOffset] = useState(() => queueOf(initialParams).offset);
  const syncRequested = useRef(false);
  const [syncRun, setSyncRun] = useState(0);
  const turnPage = (nextOffset: number) => {
    syncRequested.current = position?.operator === '⿰';
    setOffset(nextOffset);
  };
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [gscCount, setGscCount] = useState(0);
  const [char, setChar] = useState<string | null>(initialChar || null);
  const [entry, setEntry] = useState<any>(null);
  const [models, setModels] = useState<any>({});
  const [fallbacks, setFallbacks] = useState<any>({});
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  // /api/character 这次加载的中线刷新结果：kept 保留旧中线／skipped 不能刷新（如部件模板的来源）／error 出错沿用旧中线
  const [medianRefresh, setMedianRefresh] = useState<{status:string; reason?:string}|null>(null);
  const [review, setReview] = useState('pending');
  const [accepted, setAccepted] = useState(false);
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const [reviewable, setReviewable] = useState(false);
  // 本次意见：切字或换 revision 都清空，不拿历史文案预填；历史记录（机器复判／上次人工意见）只在下方只读展示。
  const [reviewReason, setReviewReason] = useState('');
  const [previousFeedback, setPreviousFeedback] = useState('');
  const loadSequencer = useRef(createLoadSequencer());
  const [message, setMessage] = useState('加载字库…');
  const [busy, setBusy] = useState(false);
  // 从笔名走势页指过来的一笔（stroke 参数，一基）：越界或不给时与不带参数完全一样
  const strokeParam = Number(initialParams.get('stroke'));
  const focusStroke = Number.isInteger(strokeParam) && strokeParam >= 1 && strokeParam <= (candidate?.glyph?.strokes?.length ?? entry?.count ?? 0) ? strokeParam : null;
  const [progress, setProgress] = useState<'running' | {done: number; total: number} | null>(null);
  const [played, setPlayed] = useState(false);
  const [initializing, setInitializing] = useState(true);
  const [pendingReads, setPendingReads] = useState(0);
  const [completedReads, setCompletedReads] = useState(0);
  const taskActive = useRef(false);

  const task = useCallback(async (fn: () => Promise<void>) => {
    if (taskActive.current) return;
    taskActive.current = true;
    setBusy(true);
    try { await fn(); } catch (e: any) { setMessage(e.message || String(e)); }
    finally { taskActive.current = false; setProgress(null); setBusy(false); setInitializing(false); }
  }, []);

  const list = useCallback(async () => {
    const params = new URLSearchParams({q, status, offset: String(offset)});
    if (charList) params.set('chars', charList);
    else if (position) {
      params.set('operator', position.operator);
      params.set('slot', String(position.slot));
      params.set('component', position.component);
    } else if (sampleQueue) params.set('operator', '⿰');
    setPendingReads(n => n + 1);
    try {
    const data = await api('/api/catalog?' + params);
    setRows(data.rows); setTotal(data.total); setGscCount(data.gsc_count);
    // 字表里不在目录里的字服务端已跳过：说一声，别让人以为漏了
    if (data.unknown?.length) setMessage(`字表里有 ${data.unknown.length} 个字不在目录中，已忽略：${data.unknown.join('')}`);
    return data.rows as Row[];
    } finally {setPendingReads(n => n - 1); setCompletedReads(n => n + 1);}
  }, [q, status, offset, position, sampleQueue, charList]);

  // 页面不再按 URL 参数重建（换字、换页时播放器等保持原实例），所以外部跳转带来的新参数在这里同步进来。
  // 页内自己的 replaceState 不触发 hashchange、不会改 initialParams，不会和这里打架。
  const lastParams = useRef(initialParams.toString());
  useEffect(() => {
    if (initialParams.toString() === lastParams.current) return;
    lastParams.current = initialParams.toString();
    const next = queueOf(initialParams);
    setQ(initialParams.get('q') || ''); setStatus(initialParams.get('status') || '');
    setSampleQueue(next.sampleQueue); setCharList(next.charList); setPosition(next.position); setOffset(next.offset);
  }, [initialParams]);

  const load = useCallback(async (next: string) => {
    setPendingReads(n => n + 1);
    // 只有最后一次加载的响应可以落状态：快速切字时过期响应不能覆盖正在编辑的字。
    const ticket = loadSequencer.current.begin();
    try {
    const data = await api('/api/character?char=' + encodeURIComponent(next));
    if (!loadSequencer.current.isCurrent(ticket)) return;
    setChar(next); setEntry(data.entry); setModels(data.models); setFallbacks(data.fallbacks);
    setMedianRefresh(data.medianRefresh ?? null);
    setCandidate(data.candidate); setReview(data.review); setAccepted(data.accepted); setReviewConfirmed(!!data.confirmed); setReviewable(data.reviewable);
    setPlayed(false);
    setReviewReason(''); setPreviousFeedback(describePrevious(data.previous));
    setMessage(`已加载 ${next}`);
    } finally {setPendingReads(n => n - 1); setCompletedReads(n => n + 1);}
  }, []);

  useEffect(() => {
    const params = new URLSearchParams();
    if (char) params.set('char', char);
    if (q) params.set('q', q);
    if (status) params.set('status', status);
    if (charList) params.set('charList', charList);
    else if (position) {
      params.set('operator', position.operator);
      params.set('slot', String(position.slot));
      params.set('component', position.component);
      params.set('source', position.source);
    } else if (sampleQueue) params.set('operator', '⿰');
    params.set('page', String(offset / 20 + 1));
    history.replaceState(null, '', '#/' + routeName + '?' + params);
  }, [char, q, status, position, offset, sampleQueue, charList, routeName]);

  const check = useCallback(async function checkCandidate(cand: Candidate, retry=true): Promise<Candidate> {
    if (cand.status === 'failed') return cand;
    const {measure, rasterize, transferBoundary} = await import('@scripts/technical-validation/geometry');
    const original = rasterize([cand.path], 1024);
    const medians = cand.glyph.medians.map(m => m || []);
    const metrics = measure(cand.glyph.strokes, original, medians, 1024);
    let checked = await api<Candidate>('/api/check', {char: cand.char, revision: cand.revision, metrics});
    if (checked.revision !== cand.revision) return checkCandidate(checked, retry);
    const boundary=transferBoundary(cand,original,metrics);
    // 自动修正走 automaticRepairBody：两入口（页面、smooth-boundary.mjs）同一套语义，不写草稿、绑定基准候选与来源指纹。
    if(boundary)return api<Candidate>('/api/repair',automaticRepairBody(cand,{metrics:boundary.metrics,patches:boundary.patches,medians:boundary.medians}));
    if ((metrics.missing_px > 3 || metrics.overflow_px > 3) && cand.raw?.length === cand.expected_count && cand.bridges.length) {
      const restored = measure(cand.order.map(i => cand.raw![i]), original, medians, 1024);
      const improved = restored.missing_px <= metrics.missing_px && restored.overflow_px <= metrics.overflow_px
        && restored.missing_px + restored.overflow_px < metrics.missing_px + metrics.overflow_px;
      if (improved && restored.missing_px <= 3 && restored.overflow_px <= 3 && !restored.empty_strokes.length
        && !restored.fragmented_strokes.length && restored.strokes.every((s: any) => !s.median_points_outside)) {
        try { checked = await api<Candidate>('/api/repair', automaticRepairBody(cand, {metrics: restored})); } catch {}
      }
    }
    const retryTails=checked.deep_recovery&&!checked.raster_verify_tails&&
      checked.reasons.some(r=>r==='fragmented_strokes'||r==='stroke_count_mismatch');
    if(retry&&(!checked.deep_recovery||retryTails)&&checked.reasons.some(reason=>
      ['stroke_count_mismatch','extraction_error','crossing_misassigned','composite_difference','fragmented_strokes','median_points_outside'].includes(reason))){
      // 升级只沿默认→深度→尾部校验单向前进：服务端只认请求里的 retry／verifyTails，不读已存候选的标志（重复重建收敛）。
      const rebuilt=await api<Candidate>('/api/generate',{char:checked.char,previousRevision:checked.revision,retry:true,verifyTails:retryTails});
      if(!rebuilt.accepted&&rebuilt.deep_recovery)return checkCandidate(rebuilt,!checked.deep_recovery);
    }
    return checked;
  }, []);

  const generate = useCallback(async (next: string, force = false) => {
    setProgress('running');
    let c = await api<Candidate>('/api/generate', {char: next, force});
    if (!c.accepted) c = await check(c);
    await load(next);
  }, [check, load]);

  const generateMany = useCallback(async (chars: string[], label: string) => {
    if (!chars.length) return;
    setProgress({done: 0, total: chars.length});
    let failures = 0;
    const failed: string[] = [];
    for (const [i, ch] of chars.entries()) {
      try {
        const c = await api<Candidate>('/api/generate', {char: ch});
        if (!c.accepted) await check(c);
      } catch (e: any) { failures++; failed.push(`${ch}：${e.message || e}`); }
      setProgress({done: i + 1, total: chars.length});
      setMessage(`${label}：已处理 ${i + 1} / ${chars.length} 字`);
    }
    await list(); await char && load(char);
    const detail = failed.length ? `失败明细：${failed.join('；')}。` : '';
    setMessage(`${label}已处理 ${chars.length} 字，生成失败 ${failures} 字；${detail}合格结果已落盘；异常继续人工审查。`);
  }, [list, load, check, char]);

  const forceRegenerate = async () => {
    if (!char) return;
    await generate(char, true);
    setMessage(`已强制重新生成 ${char}`);
  };

  const autoKey = useRef('');
  const checkKey = useRef('');
  // 翻页／筛选后自动生成本页需要重建的候选（算法更新后 stale、失败重试、未生成）
  useEffect(() => {
    if (initializing || pendingReads || position?.operator === '⿰' || !rows.length) return;
    const key = `${q}|${status}|${offset}`;
    if (autoKey.current === key) return;
    const isFirstLoad = autoKey.current === '';
    autoKey.current = key;
    // 首次进入页面时包含当前字，后续跳过以免干扰编辑。
    const needs = rows.filter(r => !r.accepted && (isFirstLoad || r.char !== char) && ['not_generated', 'stale', 'failed', 'awaiting_geometry'].includes(r.status));
    if (needs.length) task(() => generateMany(needs.map(r => r.char), `本页自动生成（${needs.length} 字，当前字跳过）`));
  }, [rows, initializing, pendingReads]);

  useEffect(() => {
    if (position?.operator === '⿰') return;
    setInitializing(true);
    setCompletedReads(0);
    (async () => {
      try {
        const [first] = await Promise.all([list(), char ? load(char) : Promise.resolve()]);
        if (!char && first[0]?.char) await load(first[0].char);
      } catch (error: any) {setMessage(error.message || String(error));}
      finally {setInitializing(false);}
    })();
  }, [list, position]);

  useEffect(() => {
    if (position?.operator !== '⿰') return;
    const sync = syncRequested.current;
    syncRequested.current = false;
    void task(async () => {
      if (sync) setProgress('running');
      const page = await list();
      if (sync) setInitializing(false);
      if (!sync) {
        const target = char || page[0]?.char;
        if (!entry && target) await load(target);
        return;
      }
      const targets = page.filter(row => row.char !== position.source && !row.accepted);
      if (!targets.length) {
        setMessage('本页没有需要同步的字。');
        return;
      }
      setProgress({done: 0, total: targets.length});
      const params = new URLSearchParams({char: position.source, slot: String(position.slot)});
      const template = await api<{char: string}>('/api/component-template?' + params);
      const label = `从「${template.char}」同步${position.component} · 第 ${Math.floor(offset / 20) + 1} 页`;
      let synced = 0, skipped = 0, failed = 0, refreshCurrent = false;
      const unmatched: string[] = [];
      setMessage(`${label}：0 / ${targets.length}`);
      for (const [i, row] of targets.entries()) {
        try {
          const candidate = await api<Candidate>('/api/generate', {
            char: row.char, componentSource: position.source, componentSlot: position.slot,
          });
          if (candidate.skipped || candidate.accepted) {
            skipped++;
            if (candidate.skipped === 'no_match') unmatched.push(row.char);
          }
          else if (candidate.status === 'failed') failed++;
          else {
            await check(candidate,false);
            synced++;
            if (row.char === char) refreshCurrent = true;
          }
        } catch { failed++; }
        setProgress({done: i + 1, total: targets.length});
        setMessage(`${label}：${i + 1} / ${targets.length}`);
      }
      await list();
      if (refreshCurrent && char) await load(char);
      const detail = unmatched.length ? `无法可靠匹配：${unmatched.join('、')}。` : '';
      setMessage(`${label}完成：同步 ${synced} 字，跳过 ${skipped} 字，失败 ${failed} 字。${detail}`);
    });
  }, [position, offset, syncRun]);

  const canApprove = useMemo(() => {
    const c: any = candidate;
    if (!c?.geometry || !['machine_pass', 'needs_review'].includes(c.status)) return false;
    if (!c.reasons.every((r: string) => ['uncertain_stroke_correspondence','stroke_playback_review'].includes(r))) return false;
    if (c.glyph.strokes.length !== c.expected_count || c.glyph.medians.length !== c.expected_count) return false;
    if (!c.glyph.medians.every((m: any) => m?.length >= 2)) return false;
    const g = c.geometry;
    return g.missing_px <= 3 && g.overflow_px <= 3 && !g.empty_strokes.length && !g.fragmented_strokes.length
      && g.strokes.every((s: any) => !s.median_points_outside);
  }, [candidate]);

  // 中线按轮廓量的按需刷新没换成新中线时说明一句：保留的带原因（门禁不过、重判后不再自动通过、修桥区方向不一致……）
  const medianNote = (): string => {
    if (medianRefresh?.status === 'error') return `中线刷新出错，沿用旧中线：${medianRefresh.reason ?? ''}`;
    if (medianRefresh?.status === 'skipped' && /部件模板的来源/.test(medianRefresh.reason ?? '')) return `中线未刷新：${medianRefresh.reason}`;
    if (candidate?.median_refresh?.kept) return `中线未按轮廓量刷新，保留旧中线：${candidate.median_refresh.kept}`;
    if (candidate?.median_refresh?.flags_reset?.length) return `修桥区里改过的方向与按笔名量的规则相反，已按规则重取：第 ${candidate.median_refresh.flags_reset.join('、')} 笔`;
    if (candidate?.median_refresh?.pending_review) return `新中线已换、待你采纳（y 采纳，产物换成新中线；n 退回）：${candidate.median_refresh.pending_review}`;
    return '';
  };
  const approvalReason = () => {
    if (accepted) return reviewConfirmed ? '已验收 ✓ 已人工确认' : '已自动验收 ✓（可追认人工确认）';
    if (!candidate) return '请先生成候选。';
    if (candidate.status === 'stale') return '候选已过期，翻页或重新进入本页会自动重建。';
    if (candidate.status === 'failed') return '生成失败：' + (candidate.error || '未知原因') + '。';
    if (!canApprove) {
      const issues: string[] = [];
      const g = candidate.geometry;
      if (!g) issues.push('尚未完成几何检查');
      else {
        if (g.missing_px > 3) issues.push(`合成缺失 ${g.missing_px} 像素（>3）`);
        if (g.overflow_px > 3) issues.push(`合成溢出 ${g.overflow_px} 像素（>3）`);
        if (g.empty_strokes?.length) issues.push(`空笔画 ${g.empty_strokes.length} 笔`);
        if (g.fragmented_strokes?.length) issues.push(`碎片笔画 ${g.fragmented_strokes.length} 笔`);
        const outside = g.strokes?.filter((s: any) => s.median_points_outside > 0).length || 0;
        if (outside) issues.push(`中线越界 ${outside} 笔`);
      }
      if (candidate.glyph.strokes.length !== candidate.expected_count)
        issues.push(`笔数不符：实际 ${candidate.glyph.strokes.length} / 预期 ${candidate.expected_count}`);
      if (!candidate.glyph.medians.every((m: any) => m?.length >= 2))
        issues.push('部分笔画中线未生成');
      const blocking = candidate.reasons?.filter((r: string) => !['uncertain_stroke_correspondence','stroke_playback_review'].includes(r)) || [];
      for (const r of blocking) issues.push(labels[r] || r);
      // 阻断时也列出逐笔检查的笔号与度量（区域鼓包在第几笔、哪一侧、多宽）
      for(const c of candidate.automatic_review?.stroke_checks??[])if(!issues.some(i=>i.startsWith(`第 ${c.stroke} 笔${c.rule}`)))issues.push(`第 ${c.stroke} 笔${c.rule}：${c.detail}`);
      if (!issues.length) issues.push('存在对应不确定提示，建议完整播放核对笔顺后验收。');
      return issues.join('；') + '。';
    }
    const gate=candidate.automatic_review;
    const prior=priorNote(gate?.prior);
    if(gate?.requires_review){
      const notes=[];
      if(prior)notes.push(prior);
      // 逐笔检查（区域鼓包、中线覆盖不足、名形、接缝）：笔号＋规则＋度量，审查者按笔号去复看
      for(const c of gate.stroke_checks??[])notes.push(`第 ${c.stroke} 笔${c.rule}：${c.detail}`);
      if(gate.crossing)notes.push(`第 ${gate.crossing.horizontal}、${gate.crossing.vertical} 笔横竖交叉归属待核`);
      if(gate.missing_evidence?.length)notes.push(`判定证据不足：${gate.missing_evidence.map(m=>({witness:'剖面（模块算不出中线）',reference_or_guide:'参考中线或骨架引导',geometry:'几何测量',log:'提取日志'}[m]??m)).join('、')}`);
      if(gate.suspect_strokes.length&&!notes.some(n=>n.startsWith('第 ')))notes.push(`请复看第 ${gate.suspect_strokes.join('、')} 笔的归属与运笔`);
      return notes.join('；')+'。';
    }
    return '几何与笔数检查通过，可验收。'+(prior?`（${prior}）`:'');
  };

  const review_ = async (decision: 'reviewed_pass' | 'needs_review' | 'skipped') => {
    if (!candidate || !char) return;
    await api('/api/review', {
      char, revision: candidate.revision, decision,
      confirmed: true,
      reason: submissionReason(reviewReason, decision),
    });
    await Promise.all([load(char), list()]);
    setMessage(labels[decision]);
  };

  const navigate = async (delta: number) => {
    const index = rows.findIndex(r => r.char === char);
    let next = index < 0 ? (delta > 0 ? 0 : rows.length - 1) : index + delta;
    if (next >= 0 && next < rows.length) { await load(rows[next].char); return; }
    if (delta < 0 && offset > 0) { turnPage(offset - 20); }
    else if (delta > 0 && offset + 20 < total) { turnPage(offset + 20); }
  };

  // 快捷键用 ref 获取最新状态，避免 useEffect 依赖闭包过期
  const stateRef = useRef({played, canApprove, candidate, accepted, reviewConfirmed});
  const taskRef = useRef(task);
  useEffect(() => {stateRef.current = {played, canApprove, candidate, accepted, reviewConfirmed}; taskRef.current = task;});

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || busy || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]')) return;
      const key = e.key.toLowerCase();
      if (!['j', 'k', 'y', 'n', ' ', 'enter'].includes(key)) return;
      e.preventDefault();
      if (key === 'j' || key === 'k') { taskRef.current(() => navigate(key === 'j' ? -1 : 1)); return; }
      if (key === 'n') { taskRef.current(() => review_('needs_review')); return; }
      if (key === 'y' || key === 'enter') {
        const s = stateRef.current;
        if (!s.canApprove) { setMessage(approvalReason()); return; }
        taskRef.current(() => review_('reviewed_pass'));
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, rows, char, offset, total]);

  const autoRepair = async () => {
    let c: any = candidate;
    // 候选过期时先强制重建（新算法可能已修复根本问题）
    if (c?.status === 'stale' && char) {
      setProgress('running');
      let regenerated = await api<Candidate>('/api/generate', {char, force: true});
      if (!regenerated.accepted) regenerated = await check(regenerated);
      await load(char);
      setMessage(regenerated.accepted || regenerated.status === 'machine_pass'
        ? '候选已过期，重建后通过检查，无需抹平'
        : `候选已过期，已重建；当前缺失 ${regenerated.geometry?.missing_px ?? '?'} / 溢出 ${regenerated.geometry?.overflow_px ?? '?'} 像素`);
      if(regenerated.status==='failed')return;
      c=regenerated;
    }
    if (!c?.geometry) return;
    setProgress('running');
    const {measure, rasterize, repairBoundary, repairMedianEndpoints} = await import('@scripts/technical-validation/geometry');
    const original=rasterize([c.path],1024), paths=c.order.map((i: number)=>c.raw[i]);
    const medians=repairMedianEndpoints(paths,c.glyph.medians.map((m: any)=>m||[]));
    let metrics = measure(paths,original,medians,1024);
    const boundary=repairBoundary(paths,original,medians);
    if(boundary)metrics=boundary.metrics;
    if (metrics.missing_px > c.geometry.missing_px || metrics.overflow_px > c.geometry.overflow_px ||
        metrics.missing_px+metrics.overflow_px>=c.geometry.missing_px+c.geometry.overflow_px&&
        metrics.fragmented_strokes.length>=c.geometry.fragmented_strokes.length &&
        !metrics.strokes.some((s: any,i: number)=>s.median_points_outside<c.geometry.strokes[i].median_points_outside)) {
      setMessage(`算法未改动：当前差异无法通过原生切口恢复或边缘像素修正消除。`);
      return;
    }
    const repaired = await api('/api/repair', {char: c.char, revision: c.revision, metrics,medians,patches:boundary?.patches});
    await load(c.char);
    setMessage(`抹平完成：缺失 ${c.geometry.missing_px} → ${repaired.geometry.missing_px}，溢出 ${c.geometry.overflow_px} → ${repaired.geometry.overflow_px} 像素，碎片笔画 ${c.geometry.fragmented_strokes.length} → ${repaired.geometry.fragmented_strokes.length}；请重新播放验收。`);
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

  const tileClass = (row: Row) => row.accepted
    ? (row.review === 'reviewed_pass' ? 't-human' : row.confirmed ? 't-auto-ok' : 't-auto')
    : row.status === 'needs_review' || row.review === 'needs_review' ? 't-review'
    : row.status === 'machine_pass' ? 't-machine'
    : row.status === 'stale' ? 't-stale'
    : row.status === 'failed' ? 't-failed'
    : 't-new';

  useEffect(() => {
    let ro: ResizeObserver | null = null, stopped = false, wideList: MediaQueryList | null = null, wideSync: (() => void) | null = null;
    const attach = () => {
      if (stopped) return;
      const a = document.getElementById('review-panel'), b = document.getElementById('order-panel');
      if (!a || !b) { requestAnimationFrame(attach); return; }
      // ≥2000px 时 order-panel 移到第一行，与 review-panel 不再同列对齐，高度同步跳过。
      const wide = matchMedia('(min-width:2000px)');
      const sync = () => {
        if (wide.matches) { a.style.height = b.style.height = ''; return; }
        if (a.style.height && a.style.height === b.style.height) return;  // 已收敛
        a.style.height = b.style.height = '';
        const h = Math.max(a.offsetHeight, b.offsetHeight);
        a.style.height = b.style.height = h + 'px';
      };
      sync();
      wide.addEventListener('change', sync);
      wideList = wide; wideSync = sync;
      ro = new ResizeObserver(sync);
      ro.observe(a); ro.observe(b);
    };
    attach();
    return () => {stopped = true; ro?.disconnect(); wideList?.removeEventListener('change', wideSync!);};
  }, [char, candidate?.revision]);

  // 外部跳转指定了字就直接切过去（不等后台任务）；没指定就清掉当前字，让初始化逻辑去加载新队列的第一行。
  const lastChar = useRef(initialChar);
  useEffect(() => {
    if (initialChar === lastChar.current) return;
    lastChar.current = initialChar;
    if (initialChar) {setChar(initialChar); void load(initialChar).catch((error: any) => setMessage(error.message || String(error)));}
    else setChar(null);
  }, [initialChar, load]);

  // 当前字候选过期时直接重建（不依赖页内列表，避免分页看不到）
  useEffect(() => {
    if (candidate?.status === 'stale' && char && !busy && !initializing && !pendingReads) {
      task(() => generate(char, true));
    }
  }, [candidate?.status, char, busy, initializing, pendingReads]);

  // 停在 awaiting_geometry 的当前字自动补一次浏览器端几何检查；失败原因直接显示，同一版本只试一次。
  useEffect(() => {
    if (candidate?.status !== 'awaiting_geometry' || !char || busy || initializing || pendingReads) return;
    const key = `${char}|${candidate.revision}`;
    if (checkKey.current === key) return;
    checkKey.current = key;
    void task(async () => {
      const checked = await check(candidate);
      await load(char);
      setMessage(`已补齐「${char}」几何检查：缺失 ${checked.geometry?.missing_px ?? '?'}／溢出 ${checked.geometry?.overflow_px ?? '?'} 像素。`);
    });
  }, [candidate, char, busy, initializing, pendingReads]);

  const structure = char ? models[char]?.glyph : null;
  const structureNames = {'⿰': '左右结构', '⿱': '上下结构', '⿲': '左中右结构', '⿳': '上中下结构'};
  const structureSlots = {'⿰': ['左', '右'], '⿱': ['上', '下'], '⿲': ['左', '中', '右'], '⿳': ['上', '中', '下']};
  const componentName = (component: string) => component === '亻' ? '亻（单人旁）' : (models[component]?.name || component);
  const transferPart = (source: string, sourceSlot: number | null, target: string, targetSlot: number | null) => task(async () => {
    setProgress('running');
    const result = await api<Candidate>('/api/generate', {char: target, componentSource: source, componentSlot: sourceSlot, targetSlot});
    const reason = result.accepted ? '目标已验收' : result.skipped === 'manual_draft' ? '目标已有人工草稿'
      : result.skipped === 'no_match' ? '轮廓无法可靠匹配' : '';
    if (reason) {setMessage(`「${source}」→「${target}」跳过：${reason}`); return;}
    if (result.status === 'failed') {setMessage(`「${source}」→「${target}」生成失败`); return;}
    await check(result,false);
    await list();
    if (target === char) await load(target);
    setMessage(`已同步「${source}」→「${target}」，可打开「${target}」检查播放效果。`);
  });

  return <>
    <div className="generation-progress">
      <progress aria-label="字形生成与同步进度" max={1}
        value={initializing ? Math.min(completedReads, 2) / 2 * 0.2
          : progress === 'running' || pendingReads > 0 && progress === null ? 0.2
          : progress ? 0.2 + 0.8 * progress.done / progress.total : 1}/>
    </div>
    <div className="queuebar">
    <div className="queue-search">
    <form onSubmit={e => {e.preventDefault(); setOffset(0); task(list);}}>
      <input value={q} onChange={e => setQ(e.target.value.replace(/[^\p{Script=Han}]/gu, ''))} placeholder="查找多字，如 一二三" maxLength={50}/>
      <select value={status} onChange={e => setStatus(e.target.value)} aria-label="自动状态">
        <option value="">全部状态</option>
        <option value="not_generated">尚未生成</option>
        <option value="machine_pass">检查通过</option>
        <option value="needs_review">需要修复</option>
        <option value="reviewable">待效果确认</option>
        <option value="failed">生成失败</option>
        <option value="stale">需要重新生成</option>
      </select>
      <button disabled={busy}>查询</button>
    </form>
    <div className="queue-structure">
      {structure?.operandList?.length > 0 && <>
        <span>{char} · {structureNames[structure.operator] || structure.operator}</span>
        {structure.operandList.map((component: string, slot: number) => (
          <button type="button" key={slot} disabled={busy}
                  aria-pressed={position?.operator === structure.operator && position?.slot === slot && position?.component === component}
                  onClick={() => {
                    syncRequested.current = structure.operator === '⿰';
                    setQ(''); setStatus(''); setOffset(0);
                    const samePosition = position?.operator === structure.operator && position?.slot === slot && position?.component === component;
                    if (char) setPosition({operator: structure.operator, slot, component, source: samePosition ? position.source : char});
                  }}>
            {structureSlots[structure.operator]?.[slot] || `位置 ${slot + 1}`} · {componentName(component)}
          </button>
        ))}
        {char && structure.operator === '⿰' && position?.operator === '⿰' &&
          structure.operandList[position.slot] === position.component && <>
          <button type="button" disabled={busy} onClick={() => transferPart(char, position.slot, position.component, null)}>
            推到独体「{position.component}」
          </button>
          <button type="button" disabled={busy} onClick={() => transferPart(position.component, null, char, position.slot)}>
            从独体「{position.component}」同步
          </button>
        </>}
      </>}
      {position?.operator === '⿰' && <button type="button" disabled={busy} onClick={() => {
        syncRequested.current = true;
        setSyncRun(run => run + 1);
      }}>同步当前页</button>}
    </div>
    </div>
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
        <span>GSC {gscCount} 字 · 当前筛选 {total} 字</span>
        <button disabled={busy || offset === 0} onClick={() => turnPage(Math.max(0, offset - 20))}>上一页</button>
        <button disabled={busy || offset + 20 >= total} onClick={() => turnPage(offset + 20)}>下一页</button>
        <button disabled={busy} onClick={() => {
          // 在 needs_review 筛选里跳到下一页（首次点击切筛选并回第一页）
          if (status !== 'needs_review') { setStatus('needs_review'); setOffset(0); }
          else setOffset(offset + 20 >= total ? 0 : offset + 20);
        }}>下一个需修复</button>
        <span className="legend">
          <i className="t-human"/>人工验收 <i className="t-auto-ok"/>自动+确认 <i className="t-auto"/>自动验收 <i className="t-machine"/>检查通过 <i className="t-review"/>需修复 <i className="t-stale"/>过期 <i className="t-failed"/>失败 <i className="t-new"/>未生成
        </span>
      </div>
    </div>
    </div>
    <p>快捷键：j 上一个字 · k 下一个字 · y／Enter 验收通过 · n 需要修复 · 输入时不触发</p>
    <p id="message" role="status">{message}</p>
    <main className="review">
      <section id="player-panel">
        <h2>{char ? `${char}${entry ? ` · ${entry.count} 笔 · ${entry.tier ? 'GSC ' + entry.tier + ' 级' : '扩展回归字'}` : ' · 加载中'}` : '选择目标字'}</h2>
        <StrokePlayer candidate={candidate} onPlayed={ok => setPlayed(ok)} focusStroke={focusStroke}
                      disabled={busy} onAutoRepair={() => task(autoRepair)} onForceRegenerate={() => task(forceRegenerate)} title={metricsText}/>
        {focusStroke && <p className="approval-reason" data-focus-note>来自走势页：第 {focusStroke} 笔，播放从它开始</p>}
      </section>
      {!playerOnly && <section id="review-panel">
        <h3>笔顺与审查</h3>
        <p>{stateLine}</p>
        <ol className="seq">
          {entry?.sequence.map(([feature, source, index]: any, i: number) => (
            <li key={i}>{feature} · 来源 {source} 第 {index + 1} 笔{char ? <> · <a href={`#/median-lab?char=${encodeURIComponent(char)}&stroke=${i + 1}`} title="在中线画板里打开这一笔">画板</a></> : null}</li>
          ))}
        </ol>
        <button disabled={busy || !canApprove || (accepted && reviewConfirmed)} title={approvalReason()}
                onClick={() => task(() => review_('reviewed_pass'))}>验收通过</button>
        <p className="approval-reason" role="status">{approvalReason()}</p>
        {medianNote() ? <p className="previous-feedback" role="note">{medianNote()}</p> : null}
        {previousFeedback ? <p className="previous-feedback" role="note">{previousFeedback}</p> : null}
        <label>本次意见（笔号、预期、实见；留空记为「未描述」） <input value={reviewReason} maxLength={2000}
                                    onChange={e => setReviewReason(e.target.value)}/></label>
        <button disabled={busy} onClick={() => task(() => review_('needs_review'))}>需要修复</button>
        <button disabled={busy} onClick={() => task(() => review_('skipped'))}>跳过</button>
        <details><summary>部件树与数据来源</summary><pre className="metrics">{treeText}</pre></details>
      </section>}
      {!playerOnly && candidate?.path && candidate.status !== 'stale' && char ? <BridgeEditor key={candidate.revision} char={char} onSaved={() => task(() => generate(char, true))}/> : null}
    </main>
  </>;
}
