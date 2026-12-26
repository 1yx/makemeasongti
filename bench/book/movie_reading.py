"""Read the movements in a separate writing example, never the Song draft.

Pixel axes are y-down. Return pen centerlines in the usual 1024 em frame.
For a single-frame dot there is no timing evidence for direction. Allow
orientation by the normative class only when the visible shape supports it.
"""
from pathlib import Path
from collections import Counter
import math
import numpy as np

from bench.book.independent import read,save
from bench.book.kage import digest
from bench.book.print_motion import FOLDER


def to_em(points):
    return (np.array(points)*[1024/300,-1024/300]+[0,900]).round(2).tolist()


def oriented(ends,kind):
    u,v=ends
    x,y=v-u
    if kind=="1":
        return ends if x>0 else ends[::-1]
    return ends if y>0 else ends[::-1]


def extent(points,ink,areas):
    """Extend the centroids of successive additions to the nib on the page."""
    lo=ink[2:4]
    hi=ink[4:6]
    def tip(a,b,area):
        unit=a-b
        unit=unit/max(1e-6,np.linalg.norm(unit))
        return np.clip(a+unit*min(16.,area/32.),lo,hi)
    return np.vstack([tip(points[0],points[1],areas[0]),points,
                      tip(points[-1],points[-2],areas[-1])])


def read_pen(row,kind):
    pts=np.asarray(row["points"])
    ratios=row["ratio"]
    ends=np.asarray(row["axis"])
    if len(pts)==1:
        if kind=="5" or ratios<1.8:
            return
        return to_em(oriented(ends,kind)),"笔形与规范方向"
    if ratios>=3 and kind!="5" and len(pts)<=3:
        if (pts[-1]-pts[0])@(ends[1]-ends[0])<0:
            ends=ends[::-1]
        return to_em(ends),"新墨方向与长轴"
    return to_em(extent(pts,row["marks"],row["areas"])),"新墨时序"


def plausible(line,kind):
    a=np.array(line)
    x,y=a[-1]-a[0]
    w,h=np.ptp(a,axis=0)
    if max(w,h)<14:
        return False
    if kind=="1":
        return x>6 and -.36*x<y<3.5*x
    if kind=="2":
        return h>w*1.1 and y<-.6*h
    if kind=="3":
        return y<0 and x<0
    if kind=="4":
        return y<0 and (x>-13 or max(w,h)<230)
    if kind=="5":
        return (min(h,w)>14 and (np.linalg.norm(np.diff(a,axis=0),axis=1).sum()>1.05*math.hypot(x,y)
                or h>1.4*abs(y) or w>1.4*abs(x)))
    return False


def grasses(block):
    """A split rail printed as two consecutive collinear half strokes.

    Establish a single reading only for a pair of upright marks that pierce
    their respective halves. A different number of verticals, a missing
    bar, or two offset bars cannot be inferred to be this component.
    """
    if len(block)!=4:
        return
    parsed=[read_pen(item,t) for item,t in zip(block,"2112")]
    if any(v is None for v in parsed):
        return
    left,a,b,right=[np.array(v[0])for v in parsed]
    if any(len(v["points"])<2 for v in block[1:3]):
        return
    if not all(plausible(v,t)for v,t in zip([left,a,b,right],"2112")):
        return
    if (max(abs(v[-1,1]-v[0,1])for v in (a,b))>66 or a[-1,0]>b[0,0]+18
            or b[0,0]-a[-1,0]>210 or abs(a[-1,1]-b[0,1])>64):
        return
    for v,part in ((left,a),(right,b)):
        x,y=v.mean(axis=0)
        mid=np.interp(x,part[:,0],part[:,1])
        if not (part[0,0]-12<x<part[-1,0]+12 and v[-1,1]-10<=mid<=v[0,1]+10):
            return
    return [np.vstack([a,b]).tolist(),left.tolist(),right.tolist()]


def ear(block):
    """A three-part ear in which the upper and lower lobes are separate."""
    a,b,c=[np.asarray(s["points"]) for s in block]
    if min(len(a),len(b),len(c))<2:
        return
    if (np.ptp(a[:,0])<12 or a[-1,1]<a[0,1]+10 or a[:,0].max()<=a[-1,0]
            or b[-1,1]<b[0,1]+9 or b[:,0].max()<=b[-1,0]
            or np.linalg.norm(b[0]-a[-1])>52 or b[0,1]<a[-1,1] or
            c[-1,1]-c[0,1]<108 or np.ptp(c[:,0])>20 or c[:,0].mean()>min(a[:,0].min(),b[:,0].min())):
        return
    lines=[read_pen(item,"5")[0]for item in block[:2]]
    return [lines[0]+lines[1],read_pen(block[2],"2")[0]]


def bottom_run(block):
    """A dot and two turns above a separate long foot, at the lower left."""
    dot,a,b,tail=block
    if len(a["points"])<2 or len(tail["points"])<3:
        return
    u,v,w,x=[s["marks"] for s in block]
    if not (u[1]<v[1]<w[1]<x[1] and max(abs(u[0]-v[0]),abs(v[0]-w[0]))<32
            and abs(v[5]-w[3])<19 and w[1]>170 and
            tail["points"][-1][0]-tail["points"][0][0]>110):
        return
    start=read_pen(dot,"4")
    if not start:
        return
    segment=read_pen(a,"5")[0]
    last=read_pen(b,"4")
    if not last:
        return
    return [start[0],segment+last[0],read_pen(tail,"4")[0]]


def adapt(rows,code,form,parts):
    """Rely on published component identities, geometry and the local code.

    An offset is admissible only when all three agree. No edits to Song
    medians enter the interpretation, including in case of a count mismatch.
    """
    n=len(code)
    diff=len(rows)-n
    if diff<=0:
        return []
    found=[]
    if "艹" in form:
        for a in range(n-2):
            if code[a:a+3]!=parts["艹"]["code"]:
                continue
            if p:=grasses(rows[a:a+4]):
                found.append((a,"艹",p))
    if "阝"in form:
        for a in (0,n-2):
            if code[a:a+2]==parts["阝"]["code"] and (p:=ear(rows[a:a+3])):
                found.append((a,"阝",p))
    if code.endswith(parts["辶"]["code"]) and (p:=bottom_run(rows[-4:])):
        found.append((n-3,"辶",p))
    if len(found)==diff and all(a+len(v)<=b for (a,_,v),(b,_,w)in zip(found,found[1:])):
        return found


def translate(rows,code,form,parts):
    if not code:
        return dict(reason="缺规范笔序")
    changes=adapt(rows,code,form,parts)
    if changes is None or len(rows)!=len(code)+len(changes):
        return dict(reason="外部异体笔数未对齐")
    axes=[]
    modes=[]
    edits=[]
    changes={a:(k,p)for a,k,p in changes}
    offset=0
    while len(axes)<len(code):
        i=len(axes)
        if i in changes:
            kind,paths=changes[i]
            edits.append(dict(component=kind,first=i+1,source=offset+1,count=len(paths)+1))
            modes.extend(["按规范部件合写"]*len(paths))
            axes.extend(paths)
            offset+=len(paths)+1
            continue
        pen=read_pen(rows[offset],code[i])
        if pen is None or not plausible(pen[0],code[i]):
            return dict(reason="动画笔形或方向与规范不一致",number=i+1)
        axes.append(pen[0])
        modes.append(pen[1])
        offset+=1
    if offset!=len(rows):
        return dict(reason="未解释的参考笔画")
    return dict(rule="逐帧新增红墨",axes=axes,modes=modes,changes=edits,code=code)


def related(form,forms):
    """Resolve names in two nested operands, retaining component identities."""
    chars=set(form)
    for _ in range(2):
        chars.update("".join(forms.get(k,"") for k in sorted(chars)))
    return "".join(sorted(chars))


def prepare():
    path=FOLDER/"readings.json"
    source=read(path)
    opts=read(FOLDER/"observation-sources.json")
    if (source["sources"]!=digest(FOLDER/"observation-sources.json") or
            source["interpreter"]!=digest(Path(__file__).with_name("print_motion.py"))):
        raise ValueError("红墨提取依据已发生变化")
    table=read("external/printed-components.json")
    forms=table["ids"]
    inv=read("input.json")
    codes=read("order-reference.json")["codes"]
    rows={}
    for k,sample in source["rows"].items():
        item=opts[k]
        if (sample["url"]!=item["url"] or digest(Path(item["file"]))!=sample["sha256"]
                or sample["sha256"]!=item["sha256"] or Path(item["file"]).stem!=f"u{ord(k):x}"):
            raise ValueError("笔顺图与字头或来源不一致")
        form=forms.get(k,"")
        code=inv[k]["official"]or codes[k]
        outcome=translate(sample["strokes"],code,related(form,forms),table["components"])
        rows[k]=dict(outcome,form=form,url=sample["url"],sha256=sample["sha256"],
                     count=len(sample["strokes"]))
    files=[path,FOLDER/"observation-sources.json",Path("external/printed-components.json"),
           Path("input.json"),Path("order-reference.json")]
    save(FOLDER/"observed.json",dict(rows=rows,errors=source["errors"],
         sources={str(p):digest(p)for p in files},interpreter=digest(Path(__file__))))
    print(Counter(r.get("reason","时序参照") for r in rows.values()))


if __name__=="__main__":
    prepare()
