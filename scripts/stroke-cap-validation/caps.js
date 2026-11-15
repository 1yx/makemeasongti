import { assert, assign, vectorize, rasterize, measure, components } from '../technical-validation/geometry.js';

const CAP_SIZE=1024;
// Parse only the M/L/Z, integer, axis-aligned output produced by the shared pixel vectorizer.
function gridLoops(path) {
  return [...path.matchAll(/M([^Z]+)Z/g)].map(match=>{
    const corners=[...('M'+match[1]).matchAll(/[ML](-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g)].map(p=>[Number(p[1]),900-Number(p[2])]);
    const points=[];
    corners.forEach((a,i)=>{const b=corners[(i+1)%corners.length],length=Math.abs(b[0]-a[0])+Math.abs(b[1]-a[1]);
      assert(Number.isInteger(length)&&length>0&&(a[0]===b[0]||a[1]===b[1]),'Expected pixel-grid contour');
      for(let k=0;k<length;k++)points.push([a[0]+(b[0]-a[0])*k/length,a[1]+(b[1]-a[1])*k/length]);
    });
    return points;
  });
}
function unit(a,b) {const dx=b[0]-a[0],dy=b[1]-a[1],d=Math.hypot(dx,dy);return d?[dx/d,dy/d]:null;}
function dot(a,b){return a&&b?a[0]*b[0]+a[1]*b[1]:1;}
function neighbors(i) {const x=i%CAP_SIZE,y=Math.floor(i/CAP_SIZE);return [x?i-1:-1,x+1<CAP_SIZE?i+1:-1,y?i-CAP_SIZE:-1,y+1<CAP_SIZE?i+CAP_SIZE:-1];}
function bridges(paths,labels,lookback,maxWidth) {
  const found=[];
  paths.forEach((path,stroke)=>gridLoops(path).forEach(points=>{
    const n=points.length;
    const outside=points.map(([x,y],i)=>{const b=points[(i+1)%n],dx=b[0]-x,dy=b[1]-y;
      const px=dx===1?x:dx===-1?x-1:dy===1?x:x-1;
      const py=dx===1?y-1:dx===-1?y:dy===1?y:y-1;
      return px<0||py<0||px>=CAP_SIZE||py>=CAP_SIZE?-1:labels[py*CAP_SIZE+px];
    });
    const start=outside.findIndex(v=>v<0);if(start<0)return;
    let run=[];
    const finish=()=>{
      if(!run.length)return;
      const first=run[0],end=(run.at(-1)+1)%n,a=points[first],b=points[end],width=Math.hypot(b[0]-a[0],b[1]-a[1]);
      if(width>=3.1&&width<=maxWidth&&run.length<=width*2.5){
        const before=points[(first-lookback+n)%n],after=points[(end+lookback)%n],incoming=unit(before,a),outgoing=unit(b,after);
        const alongA=unit(a,points[(first+Math.min(lookback,run.length))%n]),alongB=unit(points[(end-Math.min(lookback,run.length)+n)%n],b);
        const cosA=dot(incoming,alongA),cosB=dot(alongB,outgoing);
        // PR #32: flat continuations are not clipped stroke tips. Group adjacent shared cuts together.
        if(incoming&&outgoing&&!(Math.min(cosA,cosB)>.89&&Math.max(cosA,cosB)>.97))found.push({stroke,a,b,incoming,outgoing,width,neighbors:[...new Set(run.map(i=>outside[i]))],boundary:run.map(i=>points[i]).concat([b]),cosines:[cosA,cosB]});
      }
      run=[];
    };
    for(let k=1;k<=n;k++){const i=(start+k)%n;if(outside[i]>=0&&outside[i]!==stroke)run.push(i);else finish();}
    finish();
  }));
  return found;
}
function restoreStrokeCaps(original,paths,medians,{depth=30,lookback=16,maxWidth=160}={}) {
  assert(depth>0&&depth<=80&&Number.isInteger(lookback)&&lookback>=2&&lookback<=64&&maxWidth>=4&&maxWidth<=256,'Invalid cap parameters');
  const started=performance.now(),labels=assign(original,medians,CAP_SIZE).labels;
  const basePaths=vectorize(labels,CAP_SIZE,medians.length),cuts=bridges(basePaths,labels,lookback,maxWidth);
  const masks=paths.map(p=>rasterize([p],CAP_SIZE)),union=rasterize(paths,CAP_SIZE),eligible=paths.map(()=>new Set());
  const caps=[];
  const fp=p=>`${p[0]} ${900-p[1]}`;
  for(const cut of cuts){
    const d=Math.min(depth,cut.width*.75),a=cut.a,b=cut.b;
    const c1=[a[0]+cut.incoming[0]*d,a[1]+cut.incoming[1]*d],c2=[b[0]-cut.outgoing[0]*d,b[1]-cut.outgoing[1]*d];
    const curve=`M${fp(a)}C${fp(c1)} ${fp(c2)} ${fp(b)}${cut.boundary.slice(0,-1).reverse().map(p=>'L'+fp(p)).join('')}Z`,patch=rasterize([curve],CAP_SIZE);
    const bounds=[a,b,c1,c2,...cut.boundary],xs=bounds.map(p=>p[0]),ys=bounds.map(p=>p[1]);
    const left=Math.max(0,Math.floor(Math.min(...xs))-1),right=Math.min(1023,Math.ceil(Math.max(...xs))+1);
    const top=Math.max(0,Math.floor(Math.min(...ys))-1),bottom=Math.min(1023,Math.ceil(Math.max(...ys))+1);
    let proposed=0;
    for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++){
      const i=y*CAP_SIZE+x;
      if(patch[i]&&original[i]&&union[i]&&!masks[cut.stroke][i]&&cut.neighbors.includes(labels[i])){eligible[cut.stroke].add(i);proposed++;}
    }
    if(proposed)caps.push({stroke:cut.stroke+1,neighbors:cut.neighbors.map(s=>s+1),curve,proposed_px:proposed});
  }
  const added=[];
  eligible.forEach((pool,s)=>{
    const queue=[];
    for(const i of pool)if(neighbors(i).some(j=>j>=0&&masks[s][j]))queue.push(i);
    // Flood the union of all cap proposals at once, so another pass cannot grow a cap further.
    const accepted=new Set(queue);
    for(let head=0;head<queue.length;head++)for(const j of neighbors(queue[head]))if(j>=0&&pool.has(j)&&!accepted.has(j)){accepted.add(j);queue.push(j);}
    for(const i of accepted)masks[s][i]=1;
    added.push(accepted.size);
  });
  const restored=masks.map((m,s)=>added[s]?vectorize(Int16Array.from(m,v=>v?0:-1),CAP_SIZE,1)[0]:paths[s]);
  return {paths:restored,caps,added_px_per_stroke:added,parameters:{depth,lookback,maxWidth},elapsed_ms:performance.now()-started};
}
function capHoles(path){
  const mask=rasterize([path],CAP_SIZE);
  return Math.max(0,components(Int16Array.from(mask,v=>v?-1:0),CAP_SIZE,1)[0].length-1);
}
function checkCaps() {
  // T-junction: the vertical median terminates at the horizontal stroke; no interior segment crossing exists.
  const outline='M200 492H492V200H532V492H824V532H200Z';
  const medians=[[[220,512],[804,512]],[[512,220],[512,512]]],original=rasterize([outline],CAP_SIZE);
  const labels=assign(original,medians,CAP_SIZE).labels,paths=vectorize(labels,CAP_SIZE,2);
  const first=restoreStrokeCaps(original,paths,medians),metrics=measure(first.paths,original,medians,CAP_SIZE),second=restoreStrokeCaps(original,first.paths,medians);
  assert(first.added_px_per_stroke[1]>0,'Endpoint contact needs a cap');
  assert(metrics.missing_px===0&&metrics.overflow_px===0&&!metrics.empty_strokes.length,'Caps must preserve the full glyph');
  assert(first.paths.every((p,i)=>capHoles(p)<=capHoles(paths[i])),'Cap restoration must not create hollow tips');
  assert(second.added_px_per_stroke.every(n=>n===0)&&JSON.stringify(first.paths)===JSON.stringify(second.paths),'Cap restoration must be idempotent');
  const separate='M200 200H240V800H200Z M400 200H440V800H400Z',separateMedians=[[[220,220],[220,780]],[[420,220],[420,780]]];
  const mask=rasterize([separate],CAP_SIZE),p=vectorize(assign(mask,separateMedians,CAP_SIZE).labels,CAP_SIZE,2);
  assert(restoreStrokeCaps(mask,p,separateMedians).added_px_per_stroke.every(n=>n===0),'Separated strokes must not get caps');
  return {status:'passed',t_junction_added_px:first.added_px_per_stroke,idempotent:true,separated_strokes_unchanged:true};
}

export { restoreStrokeCaps, checkCaps, capHoles };
