"""Build local visual review sheets from the actual finalized glyphs.

Each stroke is shown on a 100-pixel grid. Orange marks the first sample,
blue the last. All measured data stays under the selected review workspace.
Neither the panels nor the labels can override a QA decision.
"""
import argparse,math
from draft_draw import to_png
from draft_edit import OUT, BOOK, DATA, read, save, digest
from draft_publish import observe


def panels(chars, name, source, only_alerts=False):
    root=OUT/source
    paths=[]
    kinds=[]
    names=[]
    evidence={}
    for k in chars:
        p=root/f'lodged/{k}.json'
        glyph=root/f'glyphs/{k}.json'
        g=read(glyph)
        d=read(root/f'detail/{k}.json')
        raw=read(DATA/f'font-inputs/{ord(k):x}.json')['path']
        labels=d['names']
        assert len(labels)==len(g['strokes'])==len(g['medians'])
        q=read(root/f'detail/{k}-qa.json')
        assert digest(glyph)==q['verdict']['glyph_sha256']
        alerts={}
        for item in (read(OUT/f'evidence/{k}.json').get('observations',[])
                     if (OUT/f'evidence/{k}.json').exists() else []):
            if item[0]=='中线短':continue
            alerts.setdefault(item[1],[]).append(item[0])
        if not only_alerts:
            code=read(BOOK/'order-reference.json')['codes'].get(k,'')
            code=read(BOOK/'input.json')[k]['official'] or code
            analysis=observe(g,raw,labels,code)
            for item in analysis["observations"]:
                if item[0]=='中线短':continue
                alerts.setdefault(item[1],[]).append(item[0])
            evidence[k]=dict(glyph_sha256=digest(glyph),qa_sha256=digest(root/f'detail/{k}-qa.json'),
                original_font_sha256=digest(DATA/f'font-inputs/{ord(k):x}.json'),
                code=code,cross_font=q['quad_checks']['issues'],**analysis)
        if only_alerts and not alerts:continue
        tiles=[(k,'原字',raw,raw,None,[])]
        for i,(s,line,label) in enumerate(zip(g['strokes'],g['medians'],labels),1):
            if only_alerts and i not in alerts:continue
            tiles.append((k,str(i)+label,raw,s,line,alerts.get(i,[])))
        if only_alerts:paths+=tiles
        else:
            paths+=[None]*((-len(paths))%16)+tiles
    if evidence:save(OUT/f'panels/{name}.json',evidence)
    if not paths:return
    body=[]
    for j,tile in enumerate(paths):
        if tile is None:continue
        k,label,base,s,line,alerts=tile
        tx=j%16*101
        ty=j//16*117
        head='#a82f36' if alerts else '#172b39'
        body.append(f'<g transform="translate({tx},{ty})"><rect width="100" height="116" fill="#faf9f6"/>')
        body.append(f'<text x="3" y="12" fill="{head}" font-size="12" font-weight="bold">{k if line else ""}{label}</text>')
        body.append(f'<g transform="translate(0,103.5) scale(.09765625,-.09765625)"><path d="{base}" fill="#e8e5df"/><path d="{s}" fill="#152f40" fill-rule="evenodd"/>')
        if line:
            d=" ".join(f"{x:.1f},{y:.1f}"for x,y in line)
            body.append(f'<polyline points="{d}" stroke="#fae489" fill="none" stroke-width="11"/>')
            for (x,y),color in ((line[0],"#e94313"),(line[-1],"#0093d6")):
                body.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="19" fill="{color}"/>')
        body.append('</g></g>')
    to_png('panels/'+name,body,1616,math.ceil(len(paths)/16)*117)


if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--alerts',action='store_true')
    ap.add_argument('--chars')
    ap.add_argument('--name',default='part')
    ap.add_argument('--size',type=int,default=8)
    opt=ap.parse_args()
    (OUT/'panels').mkdir(exist_ok=True)
    if opt.alerts:
        panels(opt.chars or ''.join(read(OUT/'records.json')),opt.name,'',True)
    else:
        todo=opt.chars or ''.join(read(OUT/'manifest.json'))
        for i in range(0,len(todo),opt.size):
            panels(todo[i:i+opt.size],opt.name+str(i//opt.size+1),'pass0')
