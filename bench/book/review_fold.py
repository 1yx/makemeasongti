"""Local repair suggestions for a short vertical initial lost before a rightward fold.

Only outputs possible replacement trajectories. No acceptance decision or glyph
lookup. Inspect proposals on separate 100 px panels before recording an edit.
"""
import math

from shapely.geometry import LineString,box
from bench.book.review_evidence import poly


def left_run(part,y,xlimit):
    cut=part.intersection(LineString([(-200,y),(xlimit,y)]))
    body=[t for t in getattr(cut,"geoms",[cut]) if t.length>4 and t.bounds[2]<xlimit-1]
    if not body:
        return None
    edge=min(body,key=lambda x:x.bounds[0])
    return (edge.bounds[0]+edge.bounds[2])/2


def initial_fold(path,points,name):
    """Rejoin a shaft to an existing horizontal trace by two cross-sections."""
    if not name.startswith("竖折") or len(points)<3:
        return
    x0,y0=points[0]
    x1,y1=points[1]
    if x1-x0<=abs(y1-y0):
        return
    p=poly(path)
    end=1
    while end+1<len(points) and points[end+1][0]>points[end][0] and abs(points[end+1][1]-y1)<4:
        end+=1
    a,b=points[end]
    width=a-x0
    if width<160:
        return
    xlimit=x0+min(164,width*.48)
    region=p.intersection(box(x0-100,b+28,xlimit,b+275))
    if region.is_empty:
        return
    peak=region.bounds[3]
    if peak-b<42:
        return
    ya=b+(peak-b)*.33
    yb=b+(peak-b)*.46
    xa=left_run(p,ya,xlimit)
    xb=left_run(p,yb,xlimit)
    if xa is None or xb is None:
        return
    slope=(xb-xa)/(yb-ya)
    if abs(slope)>.76:
        return
    xe=xa+(b-ya)*slope
    xt=xa+(peak-ya)*slope
    vertical=p.intersection(LineString([(xt,b+10),(xt,peak+12)]))
    if vertical.is_empty or vertical.bounds[3]-b<42:
        return
    ytop=math.floor(vertical.bounds[3])-1
    lead=[[round(xt),ytop],[round(xe+.15*(xt-xe)),round(b+.15*(ytop-b))],
          [round(xe+3),round(b+2)],[round(xe+10),round(b)]]
    track=lead+[v for i,v in enumerate(points) if i>end or (v[0]>xe+19 and abs(v[1]-b)<5)]
    if len(track)<=len(lead) or not p.covers(LineString(track)):
        return
    if not LineString(track).is_simple:
        return
    return track
