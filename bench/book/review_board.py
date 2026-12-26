"""Draw diagnostic contact sheets from saved contours and medians, never assign verdicts."""
import json
import subprocess
from pathlib import Path

base = Path("build/book_11062/review")
read = lambda p: json.loads(Path(p).read_bytes())
snapshot = read("build/dual_round10_inc03/results.json")
rows = {k:v for k,v in snapshot.items() if v["state"] in ("验收待复核","阻断或证据不足")}
names = read("build/book_11062/data/catalog.json")["characters"]


def card(k, glyph, ids, i, label):
    raw = read(f"build/book_11062/data/font-inputs/{ord(k):x}.json")["path"]
    cs = ['#006e63','#984c9a','#3774b2','#ba7900','#734627']
    data = [f'<g transform="translate({(i%5)*300+2} {(i//5)*310+2})"><rect width="296" height="306" fill="#f7f5ef"/><text x="8" y="21" font-size="15" fill="#1e2837">{k} · {label} · {" ".join(str(j)+names[k]["sequence"][j-1][0] for j in ids)}</text>']
    data.append(f'<g transform="translate(9 269) scale(.27 -.27)"><path d="{raw}" fill="#c6cbce" fill-rule="evenodd"/>')
    for n,j in enumerate(ids):
        path = glyph['strokes'][j-1]
        data.append(f'<path d="{path}" fill="{cs[n%len(cs)]}" fill-opacity=".85" fill-rule="evenodd"/>')
    for n,j in enumerate(ids):
        line = glyph['medians'][j-1]
        pts = ' '.join(f'{x},{y}' for x,y in line)
        data.append(f'<polyline points="{pts}" fill="none" stroke="#ff8c62" stroke-width="5"/><circle cx="{line[0][0]}" cy="{line[0][1]}" r="8" fill="#f13a1e"/>')
    data.append('</g></g>')
    return ''.join(data)


def emit(items, prefix, output=base):
    paths = []
    for step in range(0,len(items),20):
        group = items[step:step+20]
        body = ''.join(card(k,g,t,i,n) for i,(k,g,t,n) in enumerate(group))
        file = output/f'{prefix}-{step//20:02d}.svg'
        file.write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="1240" style="background:white;font-family:sans-serif">{body}</svg>')
        paths.append(str(file.resolve()))
    subprocess.run(['node','--input-type=module','-e',"""
import { chromium } from 'playwright';
const browser = await chromium.launch();
try {
 const page = await browser.newPage({viewport:{width:1500,height:1240}});
 for (const path of process.argv.slice(1)) {
  await page.goto('file://' + path);
  await page.screenshot({path:path.slice(0,-3)+'png'});
 }
}finally{await browser.close()}
""",*paths],check=True)


def miniature(items, prefix, output=base):
    paths=[]
    for step in range(0,len(items),96):
        group=items[step:step+96]
        cells=[]
        for i,(k,g,t,label) in enumerate(group):
            x=(i%12)*117
            y=(i//12)*131
            title = "全笔" if len(t) == len(g["strokes"]) else ",".join(map(str,t))
            cells.append(f'<g transform="translate({x+6} {y+4})"><text y="14" font-size="13">{k} {title}</text><g transform="translate(0 106.89) scale(.09765625 -.09765625)">')
            for j,path in enumerate(g["strokes"],1):
                shade="#c8cdd0" if j not in t else ["#117061","#9e4c9b","#2d4891","#8a5500","#8e412e"][t.index(j)%5]
                cells.append(f'<path d="{path}" fill="{shade}" fill-rule="evenodd"/>')
            for j in t:
                line=g["medians"][j-1]
                pts=' '.join(f'{xx},{yy}' for xx,yy in line)
                cells.append(f'<polyline points="{pts}" stroke="#ff7953" fill="none" stroke-width="9"/><circle cx="{line[0][0]}" cy="{line[0][1]}" r="14" fill="#ee391e"/>')
            cells.append("</g></g>")
        file=output/f"{prefix}-{step//96:02d}.svg"
        file.write_text('<svg xmlns="http://www.w3.org/2000/svg" width="1404" height="1048" style="background:white;font-family:sans-serif">'+''.join(cells)+'</svg>')
        paths.append(str(file.resolve()))
    subprocess.run(['node','--input-type=module','-e',"""
import { chromium } from 'playwright';
const browser = await chromium.launch();
try{
const p=await browser.newPage({viewport:{width:1404,height:1048}});
for(const t of process.argv.slice(1)){await p.goto('file://'+t);await p.screenshot({path:t.slice(0,-3)+'png'})}
}finally{await browser.close()}
""",*paths],check=True)


if __name__ == '__main__':
    groups = []
    for k, v in rows.items():
        p = Path(v['folder'])
        d = read(p/f'detail/{k}-qa.json')
        g = read(p/f'glyphs/{k}.json')
        t = sorted(set(d['verdict']['suspect_strokes']+d['metrics']['fragmented_strokes']))
        groups.append((k,g,t[:5], "原稿" if v['state']=='验收待复核' else "阻断"))
    groups.sort(key=lambda row: (rows[row[0]]['state'],names[row[0]]['sequence'][row[2][0]-1][0] if row[2] else '', row[0]))
    miniature(groups,'mini')
    (base/'boards.json').write_text(json.dumps([(k,n//20) for n,(k,g,t,label) in enumerate(groups)],ensure_ascii=False))
