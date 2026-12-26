"""Display a 100px pen trace alongside a magnified local view."""
import json
import subprocess
from pathlib import Path
from collections import defaultdict,Counter
from bench.book.review_ragged import ROOT,TARGET,read,write,sha,card,allowed
from bench.book.review_evidence import poly
from shapely.geometry import Point

PLATES=TARGET/"plates"


def svg_item(k,g,n,label,p,seq,idx):
    ink=read(ROOT/f"data/font-inputs/{ord(k):x}.json")["path"]
    x,y=p
    near=Point(p)
    hits=sorted((poly(path).distance(near),i+1)for i,path in enumerate(g["strokes"])if i+1!=n)
    peers=[z for d,z in hits[:3]if d<31]
    a,b=idx%3,idx//3
    name=seq[n-1][0] if n<=len(seq) else "?"
    shape=g["strokes"][n-1]
    pts=g["medians"][n-1]
    u,v=pts[0]
    coords=" ".join(f"{i},{j}"for i,j in pts)
    bits=[f'<g transform="translate({a*518} {b*132})"><rect width="517" height="131" fill="#f0f3f5"/>',
          f'<text x="6" y="19" font-size="15" fill="#222">{k}　{n}{name}　{label}　({round(x)}, {round(y)})　邻笔 {"、".join(map(str,peers))}</text>']
    for slot in range(5):
        scale=100/1024 if slot<3 else .50
        ox=0 if slot<3 else 50-scale*x
        oy=90 if slot<3 else 50+scale*y
        bits.append(f'<svg x="{slot*103+3}" y="25" width="100" height="100" overflow="hidden"><rect width="100" height="100" fill="#fff"/><g transform="translate({ox} {oy}) scale({scale} {-scale})">')
        if slot!=1:
            shade="#233852"if slot==0 else "#dce0e5"
            bits.append(f'<path d="{ink}" fill="{shade}" fill-rule="evenodd"/>')
        if slot==4:
            for z,c in zip(peers,["#a3427d","#788db2","#847641"]):
                bits.append(f'<path d="{g["strokes"][z-1]}" fill="{c}" fill-rule="evenodd" fill-opacity=".75"/>')
        if slot:
            bits.append(f'<path d="{shape}" fill="#006f66" fill-rule="evenodd" fill-opacity=".88" style="mix-blend-mode:multiply"/>')
        if slot in (2,3,4):
            bits.append(f'<polyline points="{coords}" stroke="#fdb656" stroke-width="{1.2/scale}" fill="none"/>')
            bits.append(f'<circle cx="{u}" cy="{v}" r="{1.9/scale}" fill="#ed4528"/>')
        if slot==4:
            bits.append(f'<circle cx="{x}" cy="{y}" r="11" fill="none" stroke="#d11115" stroke-width="2"/>')
        bits.append('</g></svg>')
    return "".join(bits)+"</g>"


def render(tag,rows,db):
    PLATES.mkdir(exist_ok=True)
    seq=read(ROOT/"data/catalog.json")["characters"]
    pages=[]
    panels=[]
    for start in range(0,len(rows),18):
        cards=[]
        name=tag+"-"+str(start//18).zfill(2)
        for j,(k,t) in enumerate(rows[start:start+18]):
            row=db[k]
            path=Path(row["path"])
            assert allowed(path)
            payload=path.read_bytes()
            assert sha(payload)==row["glyph_sha256"]
            g=json.loads(payload)
            n=t["stroke"]
            p=t["position"]
            label=t["kind"]+"　"+str(round(t.get("depth_px",t.get("extent_px",0)),1))+"px"
            cards.append(svg_item(k,g,n,label,p,seq[k]["sequence"],j))
            panels.append(dict(char=k,stroke=n,observation=t,sha256=row["glyph_sha256"],
                               image=f"plates/{name}.png",slot=j))
        dest=PLATES/(name+".svg")
        dest.write_text('<svg xmlns="http://www.w3.org/2000/svg" width="1554" height="792" style="font-family:sans-serif;background:white">'+"".join(cards)+'</svg>')
        pages.append(str(dest.resolve()))
    write(PLATES/(tag+".json"),panels)
    if pages:
        subprocess.run(["node","--input-type=module","-e","""
import { chromium } from "playwright";
const browser=await chromium.launch();
try {
 const page=await browser.newPage({viewport:{width:1554,height:792}});
 for (const p of process.argv.slice(1)){
  await page.goto("file://"+p);
  await page.screenshot({path:p.slice(0,-3)+"png"});
 }
}finally{await browser.close()}
""",*pages],check=True)
    print(tag,len(rows),len(pages),flush=True)


def points(db):
    return [(k,t)for k,r in db.items()for t in r["observations"]]


def priority(data):
    rows=points(data)
    seen=set()
    ordered=defaultdict(list)
    for k,t in sorted(rows,key=lambda z:z[1]["depth_px"],reverse=True):
        n=t["stroke"]
        if t["kind"]=="中线急回":
            tag="median"
        elif t["ink_margin_px"]>=1.84 or (t["depth_px"]>3 and t["ink_margin_px"]>=1.6):
            tag="deep"
        elif t["depth_px"]>5 or t["internal_area_px2"]>4:
            tag="long"
        else:
            continue
        if (tag,k,n)not in seen:
            ordered[tag].append((k,t))
            seen.add((tag,k,n))
    return ordered


if __name__=="__main__":
    data=read(TARGET/"observations.json")
    for tag,rows in priority(data).items():
        render(tag,rows,data)
