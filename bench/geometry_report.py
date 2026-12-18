"""Summarize held-out contour checks and within-group dispersion."""
from collections import Counter, defaultdict
import json
from pathlib import Path
import sys

import numpy as np

from engine.admission import read, production_seeds, vetoes
from engine.outline_gate import OutlineGate
from engine.outlines import shape, parse


def validate(folder):
    catalog = read(Path("data/catalog.json"))["characters"]
    gate = OutlineGate(folder / "outline-bank.npz", "")
    pool = production_seeds(Path("data"), vetoes())
    rows = defaultdict(Counter)
    for k,(file,_,_) in pool.items():
        g = read(file)
        seq = catalog[k]["sequence"]
        shapes = [shape(parse(s)) for s in g["strokes"]]
        for i,(p,line,vec) in enumerate(zip(shapes,g["medians"],gate.vectors[k],strict=True)):
            name = seq[i][0]
            neighbors = shapes[:i]+shapes[i+1:] if name == "撇" or "有" in vec[3:] else None
            r = gate.compare(k,name,vec,p,line,neighbors)
            rows[name][r["reason"] or "通过"] += 1
    return rows


def distribution(dots):
    groups = {}
    for form in ("常规点", "左点"):
        x = np.array([v for _,_,vec,_,v in dots if vec[0] == form])
        peaks = {}
        for h in (.012, .02, .03, .04):
            a = np.arange(0,1,.001)
            b = np.exp(-.5*((a[:,None]-x)/h)**2).sum(1)
            ids = np.flatnonzero((b[1:-1]>b[:-2]) & (b[1:-1]>b[2:]))+1
            peaks[str(h)] = [round(float(a[i]),3) for i in ids if b[i] > .05*b.max()]
        groups[form] = dict(n=len(x), peaks=peaks, quantiles=np.percentile(x,[0,5,25,50,75,95,100]).round(4).tolist(),
                            bins=np.histogram(x,np.linspace(0,1,41))[0].tolist())
    assert sum(g["n"] for g in groups.values()) == len(dots)
    return groups


def deviations(features):
    groups = defaultdict(list)
    for name,vec,f in features:
        groups[name,tuple(vec)].append(f)
    result = {}
    for (name,vec),rows in groups.items():
        if len(rows)<30:
            continue
        key = "笔身" if name=="撇" else "折后粗细"
        shaft = np.array([r[key] for r in rows])
        scale = np.clip(shaft/np.median(shaft), .76, 1.17)
        def error(x):
            return round(float(np.percentile(abs(x-np.median(x)),80)),2)
        result[name+" · "+" · ".join(vec)] = dict(n=len(rows),errors={
            k:[error(x),error(x/scale)] for k in rows[0]
            if k != key and not k.endswith(("角","弯度","弯折"))
            for x in [np.array([r[k] for r in rows])]})
    return result


if __name__ == "__main__":
    out = Path("build/geometry_audit")
    data = read(out/"measurements.json")
    report = dict(glyphs=data["glyphs"], counts=data["counts"], dots=distribution(data["dots"]),
                  dispersion=deviations(data["features"]), errors=data["errors"])
    if len(sys.argv)>1:
        report["checks"] = validate(Path(sys.argv[1]))
        assert {k:sum(v.values()) for k,v in report["checks"].items()} == data["counts"]
    (out/"report.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n")


def panel(report):
    """An offline summary for the regression viewer."""
    total = sum(report["counts"].values())
    blocks = []
    for form, group in report["dots"].items():
        lo, q5, _, median, _, q95, hi = group["quantiles"]
        bars = []
        for i, count in enumerate(group["bins"]):
            if not count:
                continue
            height = 120 * count / max(group["bins"])
            color = "#117565" if form=="常规点" else "#6859a2"
            bars.append(f'<rect x="{(i-6)*26+20}" y="{148-height}" width="23" height="{height}" fill="{color}"><title>{i/40:.3f}–{(i+1)/40:.3f}　{count} 笔</title></rect>')
            bars.append(f'<text x="{(i-6)*26+31}" y="{143-height}">{count}</text>')
        for i in range(6,26,2):
            bars.append(f'<text x="{(i-6)*26+20}" y="165">{i/40:.2f}</text>')
        blocks.append(f"""<div style="flex:1 1 380px"><b>{form}　{group['n']} 笔</b>
          <svg viewBox="0 0 520 180" style="aspect-ratio:auto" text-anchor="middle" font-size="11" fill="#344b49">{''.join(bars)}</svg>
          中位数 {median:.3f}　中间 90% 落在 {q5:.3f}–{q95:.3f}</div>""")
    checks = report.get("checks",{})
    rows = []
    for name,n in report["counts"].items():
        c = checks.get(name,{})
        passed = c.get("通过",0)
        missing = c.get("缺少同类样本",0)+c.get("仅有一笔独立样本",0)
        rows.append(f"<tr><td>{name}</td><td>{n}</td><td>{passed}</td><td>{missing}</td><td>{n-passed-missing}</td></tr>")
    return f"""<details id="geometry"><summary>生产集几何排查 · {report['glyphs']} 字 · {total} 笔　查看点画宽长比分布与逐笔名结果</summary>
    <p>沿轮廓等距采样 384 点，以主轴方向为长、垂直方向为宽。每格宽长比跨度 0.025，柱顶为笔数，两图纵轴独立。</p>
    <div style="display:flex;gap:22px;flex-wrap:wrap;margin:16px 0">{''.join(blocks)}</div>
    <p>常规点呈连续单峰。左点的局部峰随平滑尺度变化，暂不细分。完整点在主轴坐标中按宽长比连续对齐，覆盖端保留原检查。</p>
    <details><summary>查看 {len(rows)} 个笔名的同类轮廓检查</summary><p>剔除当前字，按已有五维标签逐笔检查。这里统计轮廓，不包含模板重试或整字验收。</p>
    <table style="width:100%;text-align:right;font-variant-numeric:tabular-nums"><tr><th>笔名</th><th>笔数</th><th>通过</th><th>样本不足</th><th>其余待查</th></tr>{''.join(rows)}</table></details></details>"""
