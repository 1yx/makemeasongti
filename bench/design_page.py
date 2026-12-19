"""Offline visual evidence for flagged Song design rules."""

import json

from bench.design_rules import CASES, OUT, D, read
from bench.design_stats import rows

atlas = json.loads(
    (D / "candidates/stroke_atlas/atlas.js").read_text().split("=", 1)[1][:-1]
)
html = [
    """<!doctype html><html lang="zh"><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1"><title>宋体规则 · 反例复核</title>
<style>body{margin:auto;padding:3vw;max-width:1400px;color:#173436;background:#f5f7f4;font:16px/1.6 system-ui}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:14px}article{padding:16px;border:1px solid #d7e0de;border-radius:12px;background:white}svg{width:100%;max-height:365px}a{color:#00675d;margin-right:1em}small{display:block;color:#546d70}h2{margin-top:2em}b{font-size:20px}</style>
<h1>宋体设计规则 · 反例复核</h1><p>绿色为目标笔，蓝色为邻笔，橙红为两笔重叠。点击图形可切换整字与局部。生产集的疑点尚未经人工判错。</p>
<nav><a href="#seat">端部衬线</a><a href="#touch">相接与交叉</a><a href="#spur">笔身突起</a><a href="#transfer">跨笔名误判</a><a href="#data">逐项数据</a></nav>"""
]


def section(key, title):
    html.append(f'</section><h2 id="{key}">{title}</h2><section>')


def card(k, i, j, note, paths=None):
    if paths is None:
        paths = [atlas["paths"][x] for x in atlas["glyphs"][k]["paths"]]
    uid = len(html)
    a = paths[i - 1]
    b = paths[j - 1] if j else ""
    title = f"{k} · 第 {i} 笔" + (f" × 第 {j} 笔" if j else "")
    html.append(
        f'<article><b>{title}</b><small>{note}</small><svg viewBox="0 -900 1024 1024"><g transform="scale(1 -1)" fill-rule="evenodd"><path fill="#e1e8e5" d="{" ".join(paths)}"/><path fill="#4e87bb" d="{b}"/><path class="target" fill="#00766a" d="{a}"/><clipPath id="c{uid}"><path d="{a}"/></clipPath><path fill="#e45124" clip-path="url(#c{uid})" d="{b}"/></g></svg></article>'
    )


section("seat", "01　切面贴合后仍标有衬线的 13 笔")
for r in sorted(rows("seats_checked"), key=lambda x: x["直身"], reverse=True):
    if r["贴合"] == "完整" and r["衬线"] != "无":
        note = "直身，优先核对标签" if r["直身"] == "是" else "端部有变化，需看外露形状"
        card(
            r["字"],
            int(r["笔"]),
            int(r["邻笔"]),
            r["方向"] + "端 · " + r["衬线"] + " · " + note,
        )
section("touch", "02　端部接触与贯穿对照")
for k, i, j in [
    ("臂", 10, 11),
    ("柑", 1, 5),
    ("十", 1, 2),
    ("腺", 10, 9),
    ("漆", 6, 4),
    ("丢", 5, 4),
]:
    card(k, i, j, "笔顺组快照", read(CASES / f"{k}.json")["order"]["paths"])
for r in sorted(rows("abut"), key=lambda r: -float(r["附近重叠"])):
    if float(r["附近重叠"]) > 1:
        card(
            r["字"],
            int(r["端笔"]),
            int(r["身笔"]),
            "生产集 · 端点附近重叠 " + r["附近重叠"] + " 平方单位",
        )
section("spur", "03　同一字不同切分与生产集的中段疑点")
for d in ("before_priority", "before_rail", "cases"):
    card("蕉", 2, 1, d, read(CASES.parent / d / "蕉.json")["order"]["paths"])
seen = set()
for r in rows("spurs"):
    key = (r["字"], r["笔"])
    if r["来源"] == "生产" and r["位置"] == "中段" and key not in seen:
        seen.add(key)
        card(r["字"], int(r["笔"]), 0, r["笔名"] + " · 局部偏离 " + r["深度"])
section("transfer", "04　跨笔名头部衬线误判")
for r in rows("transfer"):
    if r["模式"] == "跨名" and r["预测"] != r["头衬"]:
        card(
            r["笔"][0],
            int(r["笔"][1:]),
            0,
            "图谱 " + r["头衬"] + " · 预测 " + r["预测"] + " · 来自 " + r["来源"],
        )
html.append('</section><h2 id="data">逐项数据</h2>')
for f in sorted(OUT.glob("*.csv")):
    html.append(f'<a href="{f.name}">{f.stem}</a>')
html.append(
    """<script>document.querySelectorAll("svg").forEach(s=>s.onclick=()=>{let b=s.querySelector(".target").getBBox();s.setAttribute("viewBox",s.dataset.zoom?"0 -900 1024 1024":[b.x-24,-b.y-b.height-24,b.width+48,b.height+48].join(" "));s.dataset.zoom=s.dataset.zoom?"":"1"})</script></html>"""
)
(OUT / "index.html").write_text("".join(html).replace("</section><h2", "<h2", 1))
