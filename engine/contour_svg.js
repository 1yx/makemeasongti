// Display exactly the registered vector boundary used by the checker.
function contourSVG({ points, band, box, arcs = 0 }, showBand = true) {
  if (arcs) {
    const n = points.length / arcs;
    let zone = "", edges = "";
    for (let start = 0; start < points.length; start += n) {
      const run = points.slice(start, start+n);
      edges += '<polyline points="'+run.join(" ")+'"/>';
      for (let i=0; i<n-1; i+=4) {
        zone += '<polyline stroke-width="'+2*band[start+i]+'" points="'+run.slice(i,i+5).join(" ")+'"/>';
      }
    }
    return '<svg viewBox="'+box.join(" ")+'"><polygon fill="#106e62" points="'+points.join(" ")+'"/>'+
      (showBand ? '<g fill="none" opacity=".52" stroke="#8cdec7">'+zone+'</g>'+
       '<g fill="none" stroke="#07493f">'+edges+'</g>' : '')+'</svg>';
  }
  const line = points.join(" ");
  let ink = '<polygon fill="#106e62" points="' + line + '"/>';
  if (showBand) {
    let zone = "";
    for (let i = 0; i < points.length; i += 4) {
      const segment = points.slice(i, i + 5);
      if (i + 4 === points.length) segment.push(points[0]);
      zone += '<polyline stroke-width="' + 2 * band[i + 2] +
        '" points="' + segment.join(" ") + '"/>';
    }
    ink += '<g opacity=".52" fill="none" stroke="#8cdec7" stroke-linejoin="round" stroke-linecap="round">' +
      zone + '</g><polygon fill="none" stroke="#07493f" vector-effect="non-scaling-stroke" stroke-width="1" points="' +
      line + '"/>';
  }
  return '<svg viewBox="' + box.join(" ") + '">' + ink + "</svg>";
}

// The orange segments are raw normal measurements in the glyph's own frame.
function pieSections({path, lines, corner}) {
  const x=path.map(p=>p[0]),y=path.map(p=>p[1]);
  const left=Math.min(...x),top=Math.min(...y);
  const width=Math.max(...x)-left,height=Math.max(...y)-top;
  const pad=.06*Math.max(width,height);
  return '<svg viewBox="'+[left-pad,top-pad,width+2*pad,height+2*pad].join(" ")+'"><polygon points="'+path.join(" ")+'" fill="#dcece6" stroke="#075f56" stroke-width="1.4" vector-effect="non-scaling-stroke"/>'+
    (corner?'<circle cx="'+corner[0]+'" cy="'+corner[1]+'" r="'+pad*.21+'" fill="#7841a5"/>':'')+
    lines.map(([a,b])=>'<polyline points="'+[a,b].join(" ")+'" stroke="#bb5322" fill="none" stroke-width="1.5" vector-effect="non-scaling-stroke"/><circle cx="'+a[0]+'" cy="'+a[1]+'" r="'+pad*.095+'" fill="#075f56"/>').join("")+'</svg>';
}

function pieChart(model, actual) {
  const scale=actual?.scale??1;
  const x=i=>35+24*i,y=v=>171-1.4*v;
  const series=a=>a.map((v,i)=>v===null?null:[x(i),y(v)]).filter(Boolean);
  const band=[...series(model.low.map(v=>v===null?null:v*scale)),...series(model.high.map(v=>v===null?null:v*scale)).reverse()];
  const line=(a,c)=>'<polyline points="'+series(a).join(" ")+'" stroke="'+c+'" stroke-width="2.4" fill="none"/>';
  return '<svg viewBox="0 0 300 210" font-size="12" fill="#506460">'+
    [0,25,50,75,100].map(v=>'<text x="28" y="'+(y(v)+4)+'" text-anchor="end">'+v+'</text><path d="M35 '+y(v)+'h240" stroke="#d8e2de"/>').join("")+
    '<text x="35" y="15">宽度 · 字体单位</text><polygon fill="#98d5be" fill-opacity=".5" points="'+band.join(" ")+'"/>'+
    line(model.median.map(v=>v===null?null:v*scale),"#087362")+
    (actual?line(actual.width,"#c85721")+series(actual.width).map(([a,b])=>'<circle cx="'+a+'" cy="'+b+'" r="2.7" fill="#c85721"/>').join(""):"")+
    '<text x="35" y="191">5%</text><text x="155" text-anchor="middle" y="191">笔身进度</text><text x="275" text-anchor="end" y="191">95%</text></svg>';
}

function pieFacts(model, actual) {
  const rows=Object.entries(model.features).map(([k,[m]])=>{
    const unit=/角|弯折/.test(k)?"°":"";
    return k+" "+actual.features[k]+unit+(actual.normalized?.[k]!=null?" → "+actual.normalized[k]:"")+"（同类中位数 "+m+unit+"）";
  });
  return '<p style="font-size:14px">绿点沿左缘排列，橙线为实测宽度。图中绿线为同类中位数，浅绿为容差范围'+
    (actual.scale && actual.scale!==1?"，按笔身粗细整体调整至 "+Math.round(actual.scale*100)+"%":"")+
    '。<br>'+rows.join("　")+'</p>';
}

function foldChart(model, actual) {
  const rows=Object.entries(model.features).map(([key,[median,lo,hi]])=>{
    const value=actual.normalized?.[key]??actual.features[key];
    const label=model.vertical?key.replace("折后","竖段").replace("末段","竖段上部"):key;
    const unit=/角/.test(key)?"°":key.endsWith("弯度")?"%":"";
    return '<tr style="color:'+(value<lo||value>hi?'#b23810;font-weight:bold':'#174e46')+'"><td>'+label+unit+'</td><td>'+(actual.normalized?.[key]!=null?actual.features[key]+' → ':'')+value+'</td><td>'+median+'</td><td>'+lo+'–'+hi+'</td></tr>';
  });
  return '<div class="foldChart" style="overflow:auto;width:100%"><table style="border-collapse:collapse;width:100%;font:12px/1.4 system-ui;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums"><thead><tr><th>特征</th><th>实测 → 归一</th><th>中位</th><th>允许范围</th></tr></thead><tbody>'+rows.join("")+'</tbody></table></div>';
}
