import React, {useEffect, useRef, useState} from 'react';
import TransferSample from './review/TransferSample';
import sample from '../../lib/transfer-sample.json';
import ReviewPage from './review/ReviewPage';
import TracePage from './trace/TracePage';
import ManualPage from './manual/ManualPage';
import MedianLabPage from './median-lab/MedianLabPage';
import StrokeTrendsPage from './stroke-trends/StrokeTrendsPage';

type Route = {name: string; params: URLSearchParams};

function parseHash(): Route {
  const [path, query] = location.hash.slice(2).split('?');
  const name = path || 'review';
  const params = new URLSearchParams(location.hash ? query : location.search);
  // charList 只按顺序排列字，不带分隔符；URLSearchParams 会把字间的“+”解码成空格，读取时一并去掉，回写 URL 时也就不再出现。
  const charList = params.get('charList');
  if (charList !== null) params.set('charList', charList.replace(/[\s+]/g, ''));
  return {name, params};
}

const tabs = [
  {name: 'review', label: '自动生成与审查'},
  {name: 'trace', label: '描字（iPad）'},
  {name: 'manual', label: '逐笔轮廓修复'},
  {name: 'quick-review', label: '快速审查'},
  {name: 'median-lab', label: '中线画板'},
  {name: 'stroke-trends', label: '笔名走势'},
];

export default function App() {
  const [route, setRoute] = useState(parseHash());
  // 各页签记住最近一次带参数的 URL，切回时恢复；审查页与描字页共用。
  const lastHash = useRef<Record<string, string>>({});
  useEffect(() => {
    const onChange = (event: HashChangeEvent) => {
      const previous = new URL(event.oldURL);
      const name = previous.hash.slice(2).split('?')[0] || 'review';
      if (previous.hash.includes('?')) lastHash.current[name] = previous.hash;
      setRoute(parseHash());
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  // 在审查页看着某个字时，切到「中线画板」就打开这个字的第 1 笔（其余页签仍恢复各自最近一次的 URL）。
  const labHash = route.name === 'review' && route.params.get('char') ? `#/median-lab?char=${encodeURIComponent(route.params.get('char')!)}&stroke=1` : null;
  const sampleChar = route.params.get('char');
  const round = route.params.get('round') === '1' || sample.slice(0,20).some(([ch])=>ch===sampleChar) ? '1' : '2';
  return <>
    <nav className="tabs">
      {tabs.map(t => (
        <a key={t.name} href={route.name !== t.name ? (t.name === 'median-lab' ? labHash : null) || lastHash.current[t.name] || `#/${t.name}` : `#/${t.name}`}
           className={route.name === t.name ? 'active' : ''}>{t.label}</a>
      ))}
      <span style={{marginLeft: 'auto', alignSelf: 'center', color: '#888', fontSize: 14}}>
        makemeasongti
      </span>
    </nav>
    {route.name === 'trace' ? <TracePage key={route.params.toString()} initialChar={route.params.get('char') || undefined} initialParams={route.params}/> :
     route.name === 'manual' ? <ManualPage initialChar={route.params.get('char') || undefined}/> :
     route.name === 'median-lab' ? <MedianLabPage key={route.params.toString()} initialParams={route.params}/> :
     route.name === 'stroke-trends' ? <StrokeTrendsPage initialParams={route.params}/> :
     route.name==='review' && route.params.get('operator')==='⿰' && !route.params.has('component') && !route.params.has('charList') &&
       (!route.params.has('char') || sample.some(([ch])=>ch===route.params.get('char'))) ?
       <TransferSample key={round} initialChar={sampleChar} round={round}/> :
     route.name === 'quick-review' ? <ReviewPage key={route.params.toString()} initialChar={route.params.get('char') || undefined} initialParams={route.params} playerOnly routeName="quick-review"/> :
     <ReviewPage key={route.params.toString()} initialChar={route.params.get('char') || undefined} initialParams={route.params}/>}
  </>;
}
