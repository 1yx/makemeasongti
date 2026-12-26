"""Review leads for directional changes within a compound stroke.

No threshold here can approve, block or waive a glyph. A nominal hook can
have a straight end in a particular typeface. Preserve the measurements
needed to inspect the original and the exact centerline side by side.
"""
from argparse import ArgumentParser
from collections import Counter
import math

from order_roll import FINAL, read, save, slot


def measure(s, line, kai):
    name=s["name"]
    i=s["stroke"]
    l,b,r,t=s["bbox"]
    x,y=zip(*line)
    mx,nx=max(x),min(x)
    ny=min(y)
    turn=x.index(mx)
    issue=[]
    if name.startswith("横") and mx-x[0]<24:
        issue.append("横向起笔短")
    if name in ("横撇","横钩"):
        if mx-x[-1]<16 or y[turn]-y[-1]<19:
            issue.append("折点后偏离左下")
        if turn>0 and x[0]-min(x[:turn])>12:
            issue.append("横段回头")
        if y[-1]-b>30 and name=="横撇":
            issue.append("尾端高于撇底")
    if name in ("横折","竖") and y[0]-y[-1]<30:
        issue.append("竖身短")
    if name=="竖钩" and (x[0]-x[-1]<24 or y[-1]-ny<4):
        issue.append("核对竖钩原墨")
    if name in ("竖弯钩","横折弯钩","斜钩","横斜钩") and y[-1]-ny<22:
        issue.append("核对弯钩原墨")
    if name in ("撇折","撇点") and (x[0]-nx<35 or x[-1]-nx<34):
        issue.append("撇段或反向段短")
    if name in ("横折钩","竖折折钩") and mx-x[-1]<26:
        issue.append("核对折钩原墨")
    if name in ("竖提","横折提") and (x[-1]-nx<33 or y[-1]-ny<17):
        issue.append("末段提笔短")
    if name=="横折" and (x[0]-l>30 or y[-1]-b>50):
        issue.append("横折首尾内缩")
    if name=="竖" and y[-1]-b>33:
        issue.append("竖笔末端内缩")
    if name=="横" and (x[0]-l>48 or r-x[-1]>55):
        issue.append("横笔首尾内缩")
    if name in ("撇","平撇","捺","点","平点","竖") and max(v-min(y[:j+1]) for j,v in enumerate(y))>17:
        issue.append("笔中或末端上折")
    if name in ("横","竖"):
        axis,other=(x,y)if name=="横"else(y,x)
        delta=axis[-1]-axis[0]
        if delta and max(abs(v-other[0]-(other[-1]-other[0])*(axis[j]-axis[0])/delta)
                         for j,v in enumerate(other))>17:
            issue.append("横竖中段偏轴")
    ref=None
    if kai and kai["medians"][i-1]:
        points=kai["medians"][i-1]
        a,b=s["delta"]
        c,d=(points[-1][j]-points[0][j]for j in range(2))
        length=math.hypot(a,b)*math.hypot(c,d)
        if length>=1 and (a*c+b*d)/length<-.18:
            issue.append("楷样方向差异")
            ref=dict(lang=kai["source"],start=points[0],end=points[-1])
    if issue:
        return dict(stroke=i,name=name,hints=issue,start=line[0],rightmost=line[turn],
                    end=line[-1],low=ny,bbox=s["bbox"],kai=ref)


def main():
    ap=ArgumentParser(description=__doc__)
    ap.add_argument("batches",type=int,nargs="+")
    for number in ap.parse_args().batches:
        ev=read(slot(number)/"evidence.json")
        refs=read(slot(number)/"kai.json")
        leads={}
        counts=Counter()
        for k,v in ev.items():
            lines=read(FINAL/f"glyphs/{k}.json")["medians"]
            kai=refs.get(k)
            if kai and len(kai["medians"])!=len(lines):
                kai=None
            observations=[]
            for s,line in zip(v["strokes"],lines,strict=True):
                data=measure(s,line,kai)
                if data:
                    counts.update(data["hints"])
                    observations.append(data)
            if observations:
                leads[k]=observations
        save(slot(number)/"turns.json",leads)
        print(number,len(leads),dict(counts),flush=True)


if __name__=="__main__":
    main()
