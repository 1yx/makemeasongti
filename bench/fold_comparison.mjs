// Run from the repository root. Only the display selection uses example IDs.
import fs from "node:fs";
import { pathToRings } from "../geometry/outline-median.mjs";
import { foldGeometry, intervals } from "../geometry/stroke-landmarks.mjs";
import { makeAnalyzer } from "./stroke_dimensions.mjs";

const { paths, glyphs, dims } = JSON.parse(
  fs.readFileSync("data/candidates/stroke_atlas/atlas.js", "utf8").slice(12, -1),
);
const analyze = makeAnalyzer(null, paths, dims);
const rows = new Map();
for (const [k, g] of Object.entries(glyphs)) {
  if (!g.seq.some(([n]) => n === "横撇")) continue;
  const vectors = analyze(null, g, "paths");
  g.paths.forEach((id, i) => {
    if (g.seq[i][0] !== "横撇" || !vectors[i]) return;
    const rings = pathToRings(paths[id]), [x,y,w,h] = dims[id];
    const fold = foldGeometry(rings, dims[id], "横撇");
    if (!fold) return;
    const cuts = [.45,.16].map(f => {
      const level = y + f*h;
      const [l,r] = intervals(rings, 1, level)[0] ?? [x,x];
      return {l,r,level,width:r-l};
    });
    const ratio = cuts[1].width / cuts[0].width;
    if (!Number.isFinite(ratio)) return;
    rows.set(k+(i+1), {id, form:vectors[i][0], cuts, ratio, sag:fold.sag, box:[x-20,-y-h-20,w+40,h+40]});
  });
}
const pct = n => (100*n).toFixed(1)+"%";
function summary(form) {
  const values = [...rows.values()].filter(r=>r.form===form).map(r=>r.ratio).sort((a,b)=>a-b);
  const mid = values.length/2;
  return form+" · "+values.length+" 笔 · 宽度比中位数 "+pct((values[Math.ceil(mid)-1]+values[Math.floor(mid)])/2);
}
function card(key) {
  const {id,form,cuts,ratio,sag,box} = rows.get(key);
  const lines = cuts.map(({l,r,level},j)=>
    '<path stroke="'+(j?'#ffad48':'#85ddff')+'" stroke-width="6" d="M '+l+' '+level+' H '+r+'"/>');
  return `<article><b>${key} · ${form}</b><svg viewBox="${box.join(" ")}">
  <g transform="scale(1 -1)"><path fill="#006959" d="${paths[id]}"/>${lines.join("")}</g></svg>
  <strong>${pct(ratio)}</strong>　${cuts[1].width.toFixed(1)} ÷ ${cuts[0].width.toFixed(1)}
  <div>弯度 ${sag.toFixed(4)}</div></article>`;
}
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>横撇 · 折后宽度对照</title>
<style>body{font:16px/1.6 system-ui;color:#173b37;background:#f6f8f6;margin:3vw auto;padding:0 3vw;max-width:1150px}
section{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr))}
article{padding:16px;background:white;border:1px solid #d7e4dc;border-radius:12px}svg{display:block;width:100%;height:175px;margin:12px 0}
strong{font-size:22px;color:#006959}div{color:#55746c}h1{font-size:26px}p{max-width:65em}</style>
<h1>横撇 · 折后宽度对照</h1>
<p>从笔画底部向上量，在高度 45%（蓝线）和 16%（橙线）处取水平截面。橙线长度除以蓝线长度，越接近 100%，说明折后越接近等宽。</p>
<p>${summary("类似横折")}　／　${summary("横直撇")}</p>
<section>${["今4","令4","子1","吟7","黔16","欠2"].map(card).join("")}</section>
<p>图谱含历史归档。这里按当前几何推断分组，只统计可测量的笔画。「令4」已按折后收窄的特征确认为横直撇。</p></html>`;
fs.mkdirSync("build/order_validation", {recursive:true});
fs.writeFileSync("build/order_validation/folds.html", html);
