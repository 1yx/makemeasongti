"""Create non-interactive review sheets from archived documents at 100 px."""
from html import escape
import json
from pathlib import Path
import subprocess
from argparse import ArgumentParser
from order_roll import BOOK, FINAL, ROOT, read, slot

PALETTE = ("#c9364f","#264c9b","#247743","#c47606","#7f3499","#327c86","#d44788")


def paths(s, x, y, scale=100):
    return f'<g transform="translate({x} {y+scale*900/1024}) scale({scale/1024} {-scale/1024})">{s}</g>'


def layers(doc, ids):
    result=[]
    for i in ids:
        st=doc["strokes"][i-1]
        c=PALETTE[(i-1)%len(PALETTE)]
        result.append(f'<path d="{st}" fill="{c}" fill-opacity=".82"/>')
    for i in ids:
        line=doc["medians"][i-1]
        points=" ".join(f"{x:.2f},{y:.2f}" for x,y in line)
        result.append(f'<polyline points="{points}" fill="none" stroke="#121825" stroke-width="7"/>'
                      f'<circle cx="{line[0][0]}" cy="{line[0][1]}" r="12" stroke="#121825" stroke-width="4" fill="white"/>')
    return "".join(result)


def seam(key,doc,observation):
    i=observation["n"]
    j=observation["adjacent"][0] if observation["adjacent"] else None
    (a,b),(c,d)=observation["shared"]
    x=(a+c)/2
    y=(b+d)/2
    native=read(BOOK/f"data/font-inputs/{ord(key):x}.json")["path"]
    base=f'<path d="{native}" fill="#dededc"/>'
    first=f'<path d="{doc["strokes"][i-1]}" fill="#134f82"/>'
    other=f'<path d="{doc["strokes"][j-1]}" fill="#c7413b"/>' if j else ""
    result=[f'<rect width="313" height="123" fill="#f7f6f4"/><text x="4" y="15" font-size="13">{key} {i} / {j} · {x:.0f}, {y:.0f}</text>']
    result.append(paths(base+first+other,2,19))
    for left,stroke in [(106,first),(210,other or base)]:
        result.append(f'<svg x="{left}" y="19" width="100" height="100" viewBox="0 0 100 100">'
                      f'<g transform="translate(50,50) scale(.43,-.43) translate({-x},{-y})">{stroke}</g></svg>')
    return "".join(result)


def card(key,doc,old,ev,ids,heiti,kai):
    native=read(BOOK/f"data/font-inputs/{ord(key):x}.json")["path"]
    base=f'<path d="{native}" fill="#d6d6d6"/>'
    title=" ".join(str(i)+ev["strokes"][i-1]["name"] for i in ids)
    notes=" ".join(ev["signals"])
    contents=[f'<rect width="327" height="145" fill="#f8f8f6"/><text x="6" y="16" font-size="13">{escape(key)}   {escape(title)}   {escape(notes)}</text>']
    contents.append(paths(base+layers(doc,ids),6,22))
    if doc is not old:
        contents.append(paths(base+layers(old,ids),114,22))
    else:
        contents.append(paths(base+layers(doc,range(1,len(doc["strokes"])+1)),114,22))
    if heiti:
        contents.append(f'<image href="data:image/png;base64,{heiti}" x="226" y="25" width="100" height="100" opacity=".45"/>')
    if kai and len(kai["medians"])==len(doc["medians"]):
        items=[]
        for j, line in enumerate(kai["medians"],1):
            points=" ".join(f"{x},{y}"for x,y in line)
            color=PALETTE[(j-1)%len(PALETTE)] if j in ids else "#a0a0a0"
            items.append(f'<polyline points="{points}" stroke="{color}" stroke-width="{18 if j in ids else 6}" fill="none"/>')
        contents.append(paths("".join(items),226,24))
    source="GF p"+str(ev["page"]) if ev["page"] else "作者表"
    if ev["kai"]:
        source+=f' · {ev["kai"]} {ev["kai_count"]}笔'
    contents.append(f'<text x="6" y="138" font-family="Arial" fill="#535761" font-size="12">{source}  {ev["code"]}</text>')
    return "".join(contents)


def render(batch,mode):
    ev=read(batch/"evidence.json")
    heiti=read(batch/"heiti.json")
    kai=read(batch/"kai.json")
    keys=list(ev)
    changed={p.stem for p in (ROOT/"glyphs").glob("*.json")}
    if mode=="priority":
        keys=[k for k in keys if ev[k]["signals"]]
        keys.sort(key=lambda k:(list(ev[k]["signals"])[0], k))
    if mode=="revised":
        keys=[k for k in keys if k in changed]
    if mode=="all":
        keys=[k for k in keys if not ev[k]["signals"]]
    if mode in ("joins","tips"):
        keys=[(k,obs)for k,observations in read(batch/(mode+".json")).items()for obs in observations]
    sizes=dict(priority=(4,5,331,149),all=(10,8,111,119),revised=(4,5,331,149),joins=(4,6,317,127))
    cols,rows,w,h=sizes["joins" if mode=="tips" else mode]
    per=cols*rows
    files=[]
    for pos in range(0,len(keys),per):
        sub=keys[pos:pos+per]
        height=((len(sub)+cols-1)//cols)*h
        svg=[f'<svg xmlns="http://www.w3.org/2000/svg" width="{w*cols}" height="{height}"><rect width="100%" height="100%" fill="white"/>']
        for j,k in enumerate(sub):
            if mode in ("joins","tips"):
                k,obs=k
                item=seam(k,read(FINAL/f"glyphs/{k}.json"),obs)
                svg.append(f'<g transform="translate({j%cols*w},{j//cols*h})">{item}</g>')
                continue
            old=read(FINAL/f"glyphs/{k}.json")
            if mode=="revised":
                doc=read(ROOT/f"glyphs/{k}.json")
                ids=[n+1 for n in range(len(doc["strokes"])) if any(doc[field][n]!=old[field][n] for field in ("strokes","medians"))]
            else:
                doc=old
                ids=sorted({i for issues in ev[k]["signals"].values() for i in issues})
            if mode=="all":
                body=paths(layers(doc,range(1,len(doc["strokes"])+1)),5,15)
                item=f'<rect width="109" height="117" fill="#f7f6f4"/><text x="4" y="14" font-size="12">{k} {j+1}</text>{body}'
            else:
                item=card(k,doc,old,ev[k],ids,heiti.get(k),kai.get(k))
            svg.append(f'<g transform="translate({j%cols*w},{j//cols*h})">{item}</g>')
        svg.append("</svg>")
        f=batch/f"{mode}{pos//per}.svg"
        f.write_text("".join(svg))
        files.append(str(f.resolve()))
    return files


def main():
    ap=ArgumentParser()
    ap.add_argument("--batches",type=int,nargs="+",required=True)
    ap.add_argument("--modes",nargs="+",default=["priority","all"])
    opt=ap.parse_args()
    files=[f for n in opt.batches for mode in opt.modes for f in render(slot(n),mode)]
    js="""import { chromium } from 'playwright';
    const b=await chromium.launch();
    try {
      const page=await b.newPage();
      for (const f of JSON.parse(process.argv[1])) {
        await page.goto('file://'+f);
        await page.locator('svg').first().screenshot({path:f.replace(/svg$/,'png')});
      }
    } finally { await b.close(); }"""
    subprocess.run(["node","--input-type=module","-e",js,json.dumps(files)],check=True)
    print(len(files))


if __name__=="__main__":
    main()
