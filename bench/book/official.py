"""Measure highlighted stroke locations on locally rendered GF 0023 pages.

Only numeric positions are cached. Confirm every printed code against the
official TSV before associating any measurements with a glyph.
"""
import collections
import json
import re
import subprocess
from pathlib import Path
import cv2
import numpy as np

pdf=Path("../../../../vendor/standards/gf-0023-2020.pdf")
data=json.loads(Path("input.json").read_bytes())
pages=Path("official.html").read_text().split('<page ')[1:]
def words(pg):
 return [((float(x)+float(xx))/2,(float(y)+float(yy))/2,t) for x,y,xx,yy,t in re.findall(r'<word xMin="(.*?)" yMin="(.*?)" xMax="(.*?)" yMax="(.*?)">(.*?)</word>',pg)]
keys=list(data)
table={}
for n,page in enumerate(pages,1):
 if n<9: continue
 w=words(page)
 for col in range(2):
  o=215.4*col
  entries=sorted((y,keys[int(t)-1]) for x,y,t in w if re.fullmatch(r'\d{4}',t) and abs(x-o-241)<6 and 140<y<743)
  digits=[(x,y,t) for x,y,t in w if 119<x-o<218 and 145<y<743 and t in '12345' and len(t)==1]
  for i,(y,k) in enumerate(entries):
   d=sorted([(round(y2,1),round(x,1),t) for x,y2,t in digits if min(entries,key=lambda e:abs(e[0]+8-y2))[1]==k])
   table[k]=n,col,y,d

by_page=collections.defaultdict(dict)
if len(table)!=8105:
    raise ValueError("incomplete page index")
for k,(n,c,y,d) in table.items():
    if ''.join(t for _,_,t in d)!=data[k]['official']:
        raise ValueError("printed code mismatch "+k)
    by_page[n][k]=d
base=Path("standard")
base.mkdir(exist_ok=True)
Path("progress").mkdir(exist_ok=True)
cv2.setNumThreads(1)

def inspect(n,entries):
    raw=subprocess.check_output(["pdftoppm","-f",str(n),"-singlefile","-r","288",str(pdf)])
    im=cv2.imdecode(np.frombuffer(raw,np.uint8),cv2.IMREAD_COLOR)
    result={}
    for k,slots in entries.items():
        ink=[]
        for y,x,kind in slots:
            u,v=round(x*4),round(y*4)
            patch=im[v-102:v-22,u-26:u+31]
            mask=(patch[:,:,2].astype("int16")-patch[:,:,1])>65
            # Discard single-pixel contamination from adjacent cells.
            count,labels,stats,_=cv2.connectedComponentsWithStats(mask.astype("uint8"))
            if count>1:
                size=stats[1:,4]
                mask=np.isin(labels,1+np.where(size>=max(4,max(size)*.075))[0])
            yy,xx=np.where(mask)
            ink.append([xx,yy])
        points=[]
        for xx,yy in ink:
            if len(xx)<4:
                points.append(None)
            else:
                points.append([round(float(a),2) for a in (xx.mean(),yy.mean(),xx.min(),yy.min(),xx.max(),yy.max(),len(xx))])
        result[k]=dict(page=n,marks=points)
    return result

for n,entries in sorted(by_page.items()):
    target=base/f"{n}.json"
    if target.exists():continue
    Path("progress/standard.json").write_text(json.dumps(dict(name="规范笔位核对",keys="".join(entries)[:8],batch=True)))
    result=inspect(n,entries)
    tmp=target.with_suffix(".tmp")
    tmp.write_text(json.dumps(result,ensure_ascii=False))
    tmp.replace(target)
    if n%10==0:print(n,flush=True)
Path("progress/standard.json").write_text("{}")
