"""Render SVG panels of measured native outlines and provisional strokes."""
from draft_candidates import ROOT, BOOK, OUT, DATA, source, read
from engine.outlines import shape,parse
from pathlib import Path
import argparse
import subprocess
from html import escape
import math

PALETTE=['#db3950','#006db2','#0c9579','#f78f18','#7b4bc1','#747c08','#c8449d','#169dca','#332e6e','#7d5436']

def to_png(name, body, w, h):
    file=(OUT/(name+'.svg')).resolve()
    file.write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}"><rect width="100%" height="100%" fill="#fff"/><g font-family="sans-serif">{"".join(body)}</g></svg>')
    subprocess.run(['node','--input-type=module','-e',"""
import {chromium} from 'playwright';
const b=await chromium.launch();
try{
 const p=await b.newPage({viewport:{width:Number(process.argv[2]),height:Number(process.argv[3])}});
 await p.goto('file://'+process.argv[1]+'.svg');
 await p.screenshot({path:process.argv[1]+'.png'});
}finally{await b.close()}
""",str(file.with_suffix('')),str(w),str(h)],check=True)

def sheet(chars,name,columns=4,size=290,folder=None,number=False,grid=False):
    orig=source()
    row_height=size+48
    panel=[]
    for j,k in enumerate(chars):
        d=read(orig[k]/f'detail/{k}.json')
        paths=d['review_outlines']
        if folder:
            f=OUT/folder/f'glyphs/{k}.json'
            if f.exists():paths=read(f)['strokes']
        base=read(DATA/f'font-inputs/{ord(k):x}.json')['path']
        issues=[r['stroke'] for r in d['outline_gate']['checks'] if r['reason']]
        x=j%columns*size;y=j//columns*row_height
        panel.append(f'<g transform="translate({x} {y})"><rect x="1" y="1" width="{size-2}" height="{row_height-2}" fill="#fcfcf8" stroke="#ddd"/>')
        panel.append(f'<text x="7" y="17" font-size="15" fill="#20202c">{k}　'+' '.join(str(i+1)+n for i,n in enumerate(d['names']) if d['parts'][i]!=1)+'</text>')
        sc=size/1040
        panel.append(f'<g transform="translate(0 {17+912*sc}) scale({sc} {-sc})"><path d="{base}" fill="#1e2224"/>')
        labels=[]
        for i,s in enumerate(paths):
            if not s:continue
            color=PALETTE[i%len(PALETTE)]
            panel.append(f'<path d="{s}" fill="{color}" fill-rule="evenodd" fill-opacity=".82" stroke="#fff" stroke-width="1"/>')
            if number:
                g=shape(parse(s))
                if not g.is_empty:
                    p=g.representative_point();labels.append(f'<text x="{p.x*sc:.0f}" y="{17+(912-p.y)*sc:.0f}" font-size="11" fill="#15151d" text-anchor="middle" paint-order="stroke" stroke="#fff" stroke-width="3">{i+1}</text>')
        panel.append('</g>')
        if grid:
            for x0 in range(100,1001,100):
                panel.append(f'<path stroke="#0005" stroke-width=".5" d="M {x0*sc} 17 v {size}"/>')
                panel.append(f'<text x="{x0*sc}" y="{size+22}" font-size="9">{x0}</text>')
            for y0 in range(-100,901,100):
                yp=17+(912-y0)*sc
                panel.append(f'<path stroke="#0005" stroke-width=".5" d="M 0 {yp} h {size}"/>')
                panel.append(f'<text x="1" y="{yp}" font-size="9">{y0}</text>')
        panel.extend(labels)
        panel.append(f'<text x="8" y="{size+39}" font-size="12">疑笔　'+','.join(map(str,issues))+'</text></g>')
    to_png(name,panel,size*columns,row_height*math.ceil(len(chars)/columns))

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument('chars')
    p.add_argument('name')
    p.add_argument('--columns',type=int,default=4)
    p.add_argument('--size',type=int,default=290)
    p.add_argument('--folder',default=None)
    p.add_argument('--numbers',action='store_true')
    p.add_argument('--grid',action='store_true')
    args=p.parse_args()
    sheet(args.chars,args.name,args.columns,args.size,args.folder,args.numbers,args.grid)
