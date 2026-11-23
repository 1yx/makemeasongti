import React, {useEffect, useRef, useState} from 'react';
import TransferSample from './review/TransferSample';
import sample from '../../lib/transfer-sample.json';
import ReviewPage from './review/ReviewPage';
import TracePage from './trace/TracePage';
import ManualPage from './manual/ManualPage';

type Route = {name: string; params: URLSearchParams};

function parseHash(): Route {
  const [path, query] = location.hash.slice(2).split('?');
  const name = path || 'review';
  return {name, params: new URLSearchParams(location.hash ? query : location.search)};
}

const tabs = [
  {name: 'review', label: '自动生成与审查'},
  {name: 'trace', label: '描字（iPad）'},
  {name: 'manual', label: '逐笔轮廓修复'},
];

export default function App() {
  const [route, setRoute] = useState(parseHash());
  const lastReview = useRef('#/review');
  useEffect(() => {
    const onChange = (event: HashChangeEvent) => {
      const previous = new URL(event.oldURL);
      if (previous.hash.startsWith('#/review?')) lastReview.current = previous.hash;
      setRoute(parseHash());
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const sampleChar = route.params.get('char');
  const round = route.params.get('round') === '1' || sample.slice(0,20).some(([ch])=>ch===sampleChar) ? '1' : '2';
  return <>
    <nav className="tabs">
      {tabs.map(t => (
        <a key={t.name} href={t.name === 'review' && route.name !== 'review' ? lastReview.current : `#/${t.name}`}
           className={route.name === t.name ? 'active' : ''}>{t.label}</a>
      ))}
      <span style={{marginLeft: 'auto', alignSelf: 'center', color: '#888', fontSize: 14}}>
        makemeasongti
      </span>
    </nav>
    {route.name === 'trace' ? <TracePage initialChar={route.params.get('char') || undefined}/> :
     route.name === 'manual' ? <ManualPage initialChar={route.params.get('char') || undefined}/> :
     route.name==='review' && route.params.get('operator')==='⿰' && !route.params.has('component') && !route.params.has('charList') &&
       (!route.params.has('char') || sample.some(([ch])=>ch===route.params.get('char'))) ?
       <TransferSample key={round} initialChar={sampleChar} round={round}/> :
     <ReviewPage key={route.params.toString()} initialChar={route.params.get('char') || undefined} initialParams={route.params}/>}
  </>;
}
