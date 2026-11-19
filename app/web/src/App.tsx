import React, {useEffect, useState} from 'react';
import ReviewPage from './review/ReviewPage';
import TracePage from './trace/TracePage';
import ManualPage from './manual/ManualPage';

type Route = {name: string; params: URLSearchParams};

function parseHash(): Route {
  const [path, query] = location.hash.slice(2).split('?');
  const name = path || 'review';
  return {name, params: new URLSearchParams(query || '')};
}

const tabs = [
  {name: 'review', label: '自动生成与审查'},
  {name: 'trace', label: '描字（iPad）'},
  {name: 'manual', label: '逐笔轮廓修复'},
];

export default function App() {
  const [route, setRoute] = useState(parseHash());
  useEffect(() => {
    const onChange = () => setRoute(parseHash());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  return <>
    <nav className="tabs">
      {tabs.map(t => (
        <a key={t.name} href={`#/${t.name}`}
           className={route.name === t.name ? 'active' : ''}>{t.label}</a>
      ))}
      <span style={{marginLeft: 'auto', alignSelf: 'center', color: '#888', fontSize: 14}}>
        makemeasongti
      </span>
    </nav>
    {route.name === 'trace' ? <TracePage initialChar={route.params.get('char') || undefined}/> :
     route.name === 'manual' ? <ManualPage initialChar={route.params.get('char') || undefined}/> :
     <ReviewPage key={route.params.toString()} initialChar={route.params.get('char') || undefined} initialParams={route.params}/>}
  </>;
}
