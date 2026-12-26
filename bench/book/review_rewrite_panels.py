"""Render original, input, browser copy and localized changes at 100 CSS px."""
import subprocess
from bench.book.review_rewrite import ROOT,TARGET,read,save


def cell(k,n,g,stroke,raw,dot=None):
    path=g["strokes"][stroke-1]
    m=g["medians"][stroke-1]
    marker="" if not dot else "".join(f'<circle cx="{x}" cy="{y}" r="12" fill="#b05075"/>' for x,y in dot)
    return (f'<g transform="translate({5+103*n} 110) scale(.09765625 -.09765625)">'
          +f'<path d="{raw}" fill="#d7dce2" fill-rule="evenodd"/>'
          +f'<path d="{path}" fill="#056e63" fill-rule="evenodd"/>'
          +f'<polyline points="{" ".join(f"{x},{y}" for x,y in m)}" fill="none" stroke="#f3bd56" stroke-width="9"/>'
          +f'<circle cx="{m[0][0]}" cy="{m[0][1]}" r="12" fill="#c4381b"/>'
          +marker+'</g>')


def plates(q,table):
    views=[]
    idx={k:[] for k in q}
    for k,r in q.items():
        source=read(r["source"])
        test=read(r["mutated"])
        obs=read(TARGET/f"comparison/{k}.json")["observations"]
        ink=read(ROOT/f"data/font-inputs/{ord(k):x}.json")["path"]
        for val in obs:
            n=val["stroke"]
            h=len(views)%32
            idx[k].append([n,len(views)//32,h])
            chips=val.get("patches",[])
            marks=[((a+c)/2,(b+d)/2) for a,b,c,d in [row["box"] for row in chips]]
            info=f'{len(chips)}块' if chips else f'端点移动{sum(val.get("shift",[])):.2f}'
            if not marks:
                marks=[a for a,b in zip(test["medians"][n-1],source["medians"][n-1]) if a!=b]
            views.append(f'<g transform="translate({h%4*416} {h//4*129})">'
                +f'<rect x="0" y="0" width="413" height="126" fill="#f8f9fb"/>'
                +f'<text x="8" y="14" font-size="13">{k} {n}{table[k]["sequence"][n-1][0]}　原文津　   底稿　      复验副本　　　{info}</text>'
                +f'<g transform="translate(5 110) scale(.09765625 -.09765625)"><path d="{ink}" fill="#253746" fill-rule="evenodd"/></g>'
                +cell(k,1,source,n,ink)+cell(k,2,test,n,ink)+cell(k,3,test,n,ink,marks)+'</g>')
    paths=[]
    save(TARGET/"plates.json",idx)
    for h in range(0,len(views),32):
        p=TARGET/f"paired-{h//32:02d}.svg"
        p.write_text('<svg xmlns="http://www.w3.org/2000/svg" width="1664" height="1032" font-family="sans-serif">'
                     +"".join(views[h:h+32])+"</svg>")
        paths.append(str(p.resolve()))
    subprocess.run(["node","--input-type=module","-e","""
import { chromium } from "playwright";
const b=await chromium.launch();
try {
 const p=await b.newPage({viewport:{width:1664,height:1032}});
 for (const src of process.argv.slice(1)) {
  await p.goto("file://"+src);
  await p.screenshot({path:src.slice(0,-3)+"png"});
 }
} finally {await b.close()}
""",*paths],check=True)
