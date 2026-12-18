"""Leave each pinned reference out, publishing discrepancies for visual review."""

import json
import sys
from collections import Counter
from pathlib import Path
from html import escape

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from engine.admission import production_seeds, read, vetoes
from engine.outlines import parse, shape
from engine.outline_gate import OutlineGate
from engine.contour_model import register, resample, N
from engine.visible_arcs import sample, vertices
import numpy as np
from bench.stroke_summary import visible, fingerprint


def report(out):
    bank = OutlineGate(out / "outline-bank.npz", "")
    pool = production_seeds(ROOT / "data", vetoes(ROOT / "data"))
    summaries = json.loads(
        (ROOT / "data/candidates/stroke_atlas/summaries.js")
        .read_text()
        .split("=", 1)[1][:-1]
    )
    pins = {
        (k, i): (s["name"], s["features"], h)
        for s in summaries.values()
        for (k, i), h in zip(s["references"], s["fingerprints"], strict=True)
    }
    if len(pins) != len(bank.labels):
        raise ValueError("Use an unfiltered bank matching the current atlas")
    counts = Counter()
    differences = []
    cards = []
    for k, n, v, i in bank.labels:
        glyph = read(pool[k][0])
        path, line = glyph["strokes"][i - 1], glyph["medians"][i - 1]
        if pins[k, i] != (n, v, fingerprint(path, line)):
            raise ValueError("Reference changed: " + k)
        poly = shape(parse(path))
        neighbors = [shape(parse(s)) for j, s in enumerate(glyph["strokes"], 1) if j != i]
        r = bank.compare(k, n, v, poly, line, neighbors)
        counts[r["reason"] or "通过"] += 1
        if not r["reason"] or r["samples"] < 2:
            continue
        differences.append([k, i, n, v, r["reason"]])
        model = bank.preview(k, n, v)
        visible_path = r.get("visible_path", path)
        raw = "".join(
            f'<path fill="#e4ebe7" d="{escape(p)}"/>' for p in glyph["strokes"]
        )
        raw += f'<path fill="#bd582b" d="{escape(visible_path)}"/>'
        points = []
        if "measurement" in r:
            points = r["measurement"]
        elif "limits" in r:
            body, cuts = visible(poly, line, [x == "有" for x in v[3:]], v[0])
            record = register(body, v[0], v, n, cuts)
            if cuts:
                arcs = record[2]
                curve = np.vstack([sample(vertices(record[0], run), N//len(arcs)) for run in arcs])
            else:
                curve = resample(record[0])
            points = (curve * [1, -1]).round(1).tolist()
        sources = "、".join(a + str(j) for a, j in r["references"])
        cards.append(f"""<article id="{k}-{i}"><a href="#{k}-{i}">{k} · 第 {i} 笔 · {n}</a>　{r["reason"]}
        <p>{" · ".join(v)}　　参考 {sources}</p>
        <section><figure>已确认笔画<svg viewBox="0 -900 1024 1024"><g transform="scale(1,-1)">{raw}</g></svg></figure>
        <figure>剔除自身后的标准轮廓<div></div></figure><figure>对齐后的笔缘对照<div></div></figure></section>
        <script>draw(document.currentScript.parentElement,{json.dumps(model)},{json.dumps(points)})</script></article>""")
    links = " ".join(f'<a href="#{k}-{i}">{k}{i}</a>' for k, i, *_ in differences)
    (
        out / "references.html"
    ).write_text(f"""<!doctype html><html lang="zh"><meta charset="utf-8"><title>轮廓归纳 · 留一复查</title>
    <style>body{{max-width:1040px;margin:30px auto;padding:0 16px;font:16px/1.7 system-ui;color:#173d36;background:#f6f8f6}}
    article{{margin:20px 0;background:white;padding:18px;border-radius:12px}}section{{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}}
    figure{{margin:0;text-align:center;font-size:14px}}svg{{display:block;width:100%;height:270px}}a{{color:#076356;font-weight:bold}}p{{font-size:14px}}nav a{{display:inline-block;padding:3px 8px}}
    @media(max-width:650px){{section{{grid-template-columns:1fr}}}}</style>
    <h1>已确认笔画 · 留一复查</h1>共 {len(pins)} 笔，{counts["通过"]} 笔通过，{len(differences)} 笔出现差异，{len(pins) - counts["通过"] - len(differences)} 笔独立样本不足。
    <p>每次剔除当前字。五维顺序为基本形态、头部衬线、尾部衬线、头部覆盖、尾部覆盖。橙线表示当前笔缘，浅绿表示归纳容差带。</p>
    <nav>{links}</nav>
    <script>{(ROOT / "engine/contour_svg.js").read_text()}
    function draw(row,model,points){{
      const [a,b]=row.querySelectorAll('figure div');
      if(model.kind==="fold"){{
        a.parentElement.firstChild.textContent="内折角与笔身截面";
        b.parentElement.firstChild.textContent="剔除自身后的范围";
        if(points.features){{a.innerHTML=pieSections(points);b.innerHTML=foldChart(model,points)}}
        else a.textContent="未能定位折角";
        return;
      }}
      if(model.kind==="pie"){{
        a.parentElement.firstChild.textContent="自身笔缘测量";
        b.parentElement.firstChild.textContent="剔除自身后的宽度对照";
        a.innerHTML=pieSections(points);
        b.innerHTML=pieChart(model,points);
        return;
      }}
      a.innerHTML=contourSVG(model);
      if(!points.length){{b.textContent='未能对齐';return}}
      const [x,y,w,h]=model.box,xs=points.map(p=>p[0]),ys=points.map(p=>p[1]),X=Math.min(x,...xs)-5,Y=Math.min(y,...ys)-5;
      const count=model.arcs||1,size=points.length/count,tag=model.arcs?'polyline':'polygon';
      let lines='';
      for(let i=0;i<count;i++){{
        lines+='<'+tag+' points="'+points.slice(i*size,(i+1)*size).join(' ')+'" stroke="#eb7027" vector-effect="non-scaling-stroke" stroke-width="1.8" fill="none"/>';
      }}
      b.innerHTML=contourSVG({{...model,box:[X,Y,Math.max(x+w,...xs)-X+5,Math.max(y+h,...ys)-Y+5]}}).replace('</svg>',lines+'</svg>');
    }}</script>{"".join(cards)}</html>""")
    (out / "reference-check.json").write_text(
        json.dumps(
            dict(counts=counts, differences=differences), ensure_ascii=False, indent=2
        )
    )
    print(counts)


if __name__ == "__main__":
    report(Path(sys.argv[1]))
