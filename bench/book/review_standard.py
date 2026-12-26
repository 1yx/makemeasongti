"""Collect line images for direct comparison with GF 0023-2020."""
from pathlib import Path
import re
import json
import subprocess

from bench.book.review_evidence import ROOT, OUT, read, subset


def crop(k, page, pages, row, directory):
    fields=[((float(x)+float(xx))/2,(float(y)+float(yy))/2,t)
            for x,y,xx,yy,t in re.findall(r'<word xMin="(.*?)" yMin="(.*?)" xMax="(.*?)" yMax="(.*?)">(.*?)</word>',pages[page-1])]
    # The title of GF 0023-2020 can share its year with a numeric row label.
    x0,y0,_=next(t for t in fields if t[2]==f"{row:04d}" and
                 min(abs(t[0]-241),abs(t[0]-456.4))<6 and 140<t[1]<743)
    left=0 if x0<350 else 215.4
    entries=[(y,int(t)) for x,y,t in fields if re.fullmatch(r"\d{4}",t) and abs(x-left-241)<6 and 140<y<743]
    slots=sorted((round(y,1),round(x,1),t) for x,y,t in fields if 119<x-left<218 and 145<y<743
                 and len(t)==1 and t in "12345" and min(entries,key=lambda e:abs(e[0]+8-y))[1]==row)
    code="".join(t[2] for t in slots)
    if code!=read(ROOT/"input.json")[k]["official"]:
        raise ValueError(k+" 规范页面码不同")
    scale=6
    l=round((left+112)*scale)
    r=round((left+224)*scale)
    t=round((slots[0][0]-28)*scale)
    b=round((slots[-1][0]+5)*scale)
    image=directory/f"{k}"
    subprocess.run(["pdftoppm","-f",str(page),"-singlefile","-r",str(72*scale),
                    "-x",str(l),"-y",str(t),"-W",str(r-l),"-H",str(b-t),"-png",
                    "../../vendor/standards/gf-0023-2020.pdf",str(image)],check=True)
    return dict(page=page,row=row,code=code,image=f"{k}.png",bounds=[l,t,r,b])


def main():
    pages=(ROOT/"official.html").read_text().split("<page ")[1:]
    keys=list(read(ROOT/"input.json"))
    table={}
    target=OUT/"official"
    target.mkdir(exist_ok=True)
    for k in subset():
        src=ROOT/f"audit/{k}.json"
        if not src.is_file():
            continue
        prior=read(src)
        if not any(t[0]=="规范笔位" for t in prior["issues"]):
            continue
        table[k]=crop(k,prior["page"],pages,keys.index(k)+1,target)
        table[k]["strokes"]=[t[1] for t in prior["issues"] if t[0]=="规范笔位"]
    (target/"pages.json").write_text(json.dumps(table,ensure_ascii=False))
    print("".join(table))


if __name__=="__main__":
    main()
