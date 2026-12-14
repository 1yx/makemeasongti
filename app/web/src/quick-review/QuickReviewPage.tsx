import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {api} from '../shared';
import StrokePlayer from '../review/StrokePlayer';
import {PAGE, imageUrl, selectQueue, startIndex} from './queue.mjs';

// 快速审查：队列来自 data/ai-screen 的审图页，页面上只留审查页的 #player-panel（逐笔播放），y／n 的判定立即写入 data/ai-screen/human-review.json（经 /api/quick-review）。
// j／k 上下一张，h／l 上下翻页（每页 20 张）；判定后自动跳到下一张（可关）。写入按顺序排队，不阻塞翻页；失败的在缩略图上标出。
// charList 与审查页同一写法（连写、按给出顺序排列），只保留其中有审图页的字。

interface Image {code: string; char: string; file: string; size: number; mtime: number; tier: number}
type Decision = 'pass' | 'fail';
interface Entry {code: string; image: string; image_sha256: string; decision: Decision; at: string; history?: {decision: Decision; at: string}[]; pending?: boolean}
interface Snapshot {file: string; images: Image[]; reviews: Record<string, Entry>; counts: {total: number; judged: number; pass: number; fail: number}}
type Counts = Snapshot['counts'];

const KEYS = ['y', 'n', 'j', 'k', 'h', 'l'];
const clamp = (n: number, length: number) => Math.max(0, Math.min(length - 1, n));

export default function QuickReviewPage({initialParams}: {initialParams: URLSearchParams}) {
  const charList = initialParams.get('charList') || '';
  const [images, setImages] = useState<Image[]>([]);
  const [reviews, setReviews] = useState<Record<string, Entry>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [index, setIndex] = useState(0);
  const [auto, setAuto] = useState(initialParams.get('auto') !== '0');
  const [message, setMessage] = useState('加载审图页清单…');
  const [loading, setLoading] = useState(true);
  const [candidate, setCandidate] = useState<(any & {char: string}) | null>(null);
  const reads = useRef({ticket: 0, char: ''});
  const indexRef = useRef(0), imagesRef = useRef<Image[]>([]);
  const writes = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await api<Snapshot>('/api/quick-review');
        if (cancelled) return;
        const {images: selected, missing} = selectQueue(data.images, charList);
        setImages(selected);
        setReviews(data.reviews);
        imagesRef.current = selected;
        indexRef.current = startIndex(selected, data.reviews, {char: initialParams.get('char') || '', page: initialParams.get('page') || ''});
        setIndex(indexRef.current);
        const judged = selected.filter(image => data.reviews[image.char]).length;
        const pass = selected.filter(image => data.reviews[image.char]?.decision === 'pass').length;
        const scope = charList ? `字表 ${[...new Set([...charList])].length} 字，` : '';
        const absent = missing.length ? `；字表里 ${missing.length} 个字没有审图页：${missing.join('')}` : '';
        setMessage(selected.length
          ? `${scope}共 ${selected.length} 张，已判 ${judged}（通过 ${pass} · 不通过 ${judged - pass}）${absent}`
          : (charList ? `字表里的字都没有审图页：${missing.join('')}` : 'data/ai-screen 里没有审图页'));
      } catch (error: any) {
        if (!cancelled) setMessage(error.message || String(error));
      } finally { if (!cancelled) setLoading(false); }
    })();
    return () => {cancelled = true;};
  }, []);

  const go = useCallback((next: number) => {
    const length = imagesRef.current.length;
    if (!length) return;
    const at = clamp(next, length);
    if (at === indexRef.current) {
      if (next < at) setMessage('已是第一张');
      else if (next > at) setMessage('已是最后一张');
      return;
    }
    indexRef.current = at;
    setIndex(at);
  }, []);

  const judge = useCallback((decision: Decision) => {
    const image = imagesRef.current[indexRef.current];
    if (!image) return;
    setReviews(r => ({...r, [image.char]: {code: image.code, image: image.file, image_sha256: r[image.char]?.image_sha256 || '', decision, at: new Date().toISOString(), pending: true}}));
    setMessage(`「${image.char}」${decision === 'pass' ? '通过' : '不通过'}，正在写入`);
    writes.current = writes.current
      .then(async () => {
        const {char, counts, ...entry} = await api<Entry & {char: string; counts: Counts}>('/api/quick-review', {char: image.char, decision});
        setReviews(r => ({...r, [image.char]: entry}));
        setErrors(e => {const next = {...e}; delete next[image.char]; return next;});
        setMessage(`「${image.char}」${decision === 'pass' ? '通过' : '不通过'}，已写入 human-review.json`);
      })
      .catch((error: any) => {
        setErrors(e => ({...e, [image.char]: error.message || String(error)}));
        setMessage(`「${image.char}」写入失败：${error.message || error}（再按一次 y／n 重试）`);
      });
    if (auto) go(indexRef.current + 1);
  }, [auto, go]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || loading) return;
      if ((e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]')) return;
      const key = e.key.toLowerCase();
      if (!KEYS.includes(key)) return;
      e.preventDefault();
      if (key === 'j') go(indexRef.current - 1);
      else if (key === 'k') go(indexRef.current + 1);
      else if (key === 'h') go(indexRef.current - PAGE);
      else if (key === 'l') go(indexRef.current + PAGE);
      else judge(key === 'y' ? 'pass' : 'fail');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [loading, go, judge]);

  const current = images[index] || null;
  // 当前字的候选：播放器只挂一个实例，换字只换 candidate，不重建。
  useEffect(() => {
    const char = current?.char;
    if (!char) {setCandidate(null); return;}
    const ticket = ++reads.current.ticket;
    reads.current.char = char;
    api<{candidate: any}>('/api/character?char=' + encodeURIComponent(char))
      .then(data => {if (reads.current.ticket === ticket) setCandidate(data.candidate ? {...data.candidate, char} : null);})
      .catch((error: any) => {if (reads.current.ticket === ticket) setMessage(`「${char}」候选加载失败：${error.message || error}`);});
  }, [current?.char]);

  // 相邻几张预取；ETag 协商，图重新生成后自动换新。
  useEffect(() => {
    for (const delta of [-2, -1, 1, 2]) {
      const image = images[index + delta];
      if (image) {const preload = new Image(); preload.src = imageUrl(image.code);}
    }
  }, [index, images]);

  useEffect(() => {
    const params = new URLSearchParams();
    if (images[index]) params.set('char', images[index].char);
    if (images.length) params.set('page', String(Math.floor(index / PAGE) + 1));
    if (charList) params.set('charList', charList);
    if (!auto) params.set('auto', '0');
    history.replaceState(null, '', '#/quick-review' + (params.toString() ? '?' + params : ''));
  }, [index, images, auto, charList]);

  // 当前缩略图滚进可视区。
  useEffect(() => {
    document.querySelector('.quick-strip button[aria-current="true"]')?.scrollIntoView({inline: 'nearest', block: 'nearest'});
  }, [index]);

  const page = Math.floor(index / PAGE);
  const pages = Math.max(1, Math.ceil(images.length / PAGE));
  // 只给播放器属于当前字的候选；换字后新候选没到之前标题显示「加载中」，播放器实例不动。
  const shown = candidate && candidate.char === current?.char ? candidate : null;
  const currentReview = current ? reviews[current.char] : undefined;
  const counts = useMemo(() => {
    const c = {total: images.length, judged: 0, pass: 0, fail: 0};
    for (const image of images) {
      const r = reviews[image.char];
      if (!r) continue;
      c.judged++;
      if (r.decision === 'pass') c.pass++;
      else c.fail++;
    }
    return c;
  }, [images, reviews]);
  const failed = Object.keys(errors).length;
  const verdict = !current ? '' : errors[current.char] ? '未写入' : !currentReview ? '未判' : currentReview.decision === 'pass' ? '通过' : '不通过';
  const verdictClass = !current || verdict === '未判' ? '' : verdict === '通过' ? 'q-pass' : verdict === '不通过' ? 'q-fail' : 'q-error';

  return <>
    <div className="quick-status" id="quick-status">
      <b className="quick-char">{current?.char ?? '—'}</b>
      <span>第 {images.length ? index + 1 : 0} / {images.length} 张 · 第 {current ? page + 1 : 0} / {pages} 页</span>
      <span className={`quick-verdict ${verdictClass}`}>{verdict}{currentReview?.pending && !errors[current!.char] ? '（写入中）' : ''}</span>
      <span>已判 {counts.judged}（通过 {counts.pass} · 不通过 {counts.fail}）{failed ? ` · ${failed} 张未写入` : ''}</span>
      <label><input type="checkbox" checked={auto} onChange={e => {setAuto(e.target.checked); e.target.blur();}}/>y／n 后自动下一张</label>
      {current && <a href={`#/review?char=${encodeURIComponent(current.char)}`} title="在审查页打开：修桥、重新生成、正式验收">在审查页打开</a>}
    </div>
    <div className="quick-strip" id="quick-strip">
      {images.slice(page * PAGE, page * PAGE + PAGE).map((image, i) => {
        const at = page * PAGE + i, r = reviews[image.char];
        return <button key={image.code} type="button" aria-current={at === index}
          className={errors[image.char] ? 'q-error' : r ? (r.decision === 'pass' ? 'q-pass' : 'q-fail') : ''}
          title={`${image.char}${r ? ' · ' + (r.decision === 'pass' ? '通过' : '不通过') : ' · 未判'}`}
          onClick={() => go(at)}><img src={imageUrl(image.code)} alt="" loading="lazy"/></button>;
      })}
    </div>
    <main className="review">
      <section id="player-panel">
        <h2>{current ? `${current.char}${shown ? ` · ${shown.glyph.strokes.length} 笔` : ' · 加载中'}` : loading ? '加载中' : '选择目标字'}</h2>
        <StrokePlayer candidate={shown}/>
      </section>
    </main>
    <p id="message" role="status">{message}</p>
    <p className="quick-keys">快捷键：y 通过 · n 不通过 · j 上一张 · k 下一张 · h 上一页 · l 下一页 · 输入时不触发</p>
  </>;
}
