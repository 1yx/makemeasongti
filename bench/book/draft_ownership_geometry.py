"""Local contour edits at a stuck serif, neighboring stem or pinched branch.

The decision functions receive local geometry and individual stroke roles.
They never receive an identifier, task labels, a previous gate or a review.
Font coordinates are y-up. A candidate must preserve the two-stroke union.
"""
from __future__ import annotations

from dataclasses import dataclass
from itertools import combinations
from shapely.geometry import Point, LineString, Polygon, box
from shapely import get_parts
from shapely.ops import unary_union, split
import math

from draft_junctions import PX, bands, shape, parse
from draft_edit import outline


@dataclass
class Swap:
    name: str
    giver: int
    taker: int
    chip: Polygon
    value: float


def single(poly):
    if poly.is_empty:
        return None
    bodies=[p for p in get_parts(poly) if p.geom_type=="Polygon" and p.area>.001]
    if len(bodies)!=1:
        return None
    p=bodies[0]
    if not p.is_valid or any(Polygon(h).area>.001 for h in p.interiors):
        return None
    return Polygon(p.exterior.coords)


def lowered_caps(a):
    """Two segments continue along the same underside with a short break."""
    lo,bot,hi,top=a.bounds
    runs=[]
    pts=list(a.exterior.simplify(.2).coords)
    for p,q in zip(pts,pts[1:]):
        if abs(p[1]-q[1])>.05 or abs(p[0]-q[0])<1.35*PX:
            continue
        x,y=(p[0]+q[0])/2,p[1]
        if y<top-.48*(top-bot) or not a.contains(Point(x,y+1)):
            continue
        runs.append((min(p[0],q[0]),max(p[0],q[0]),y))
    for r,s in combinations(sorted(runs),2):
        x1,x2,y=r[1],s[0],r[2]
        if abs(y-s[2])>.03 or not 2<x2-x1<min(.35*(hi-lo),7.5*PX):
            continue
        for chip in get_parts(a.intersection(box(lo-1,bot-1,hi+1,y))):
            if chip.geom_type!="Polygon" or not .45*PX*PX<chip.area<.19*a.area:
                continue
            left,bottom,right,ceiling=chip.bounds
            if abs(ceiling-y)>.05 or left>x1+.05 or right<x2-.05:
                continue
            if right-left>10*PX or y-bottom>9*PX or y-bottom<1.8*PX:
                continue
            if chip.boundary.intersection(LineString([(x1,y),(x2,y)])).length<.84*(x2-x1):
                continue
            yield chip


def shoulder_tabs(a):
    """A small extra wedge projects past the right flank at a fold's foot."""
    left,bottom,right,top=a.bounds
    for band in bands(a,True):
        x=band.high
        if x<left+.5*(right-left) or band.hi-bottom>.83*(top-bottom):
            continue
        end=(band.lo+band.hi)/2
        for tab in get_parts(a.intersection(box(x,bottom-1,right+1,end))):
            if tab.geom_type!="Polygon" or not .42*PX*PX<tab.area<.18*a.area:
                continue
            x0,y0,x1,y1=tab.bounds
            if y1>=end-.1 or abs(x-x0)>.1 or x1-x0<.46*band.width:
                continue
            if y1-y0>1.5*band.width or x1-x0>1.56*band.width:
                continue
            yield tab


def narrow_necks(a):
    """Find side lobes joined by a neck narrower than half a display pixel."""
    # Concave side paths double back. Search only close, nonadjacent edges.
    pts=list(a.exterior.simplify(.05).coords)[:-1]
    if len(pts)<5:
        return
    n=len(pts)
    seen=[]
    for i,p in enumerate(pts):
        if p[1]<a.bounds[3]-.41*(a.bounds[3]-a.bounds[1]):
            continue
        for j,q in enumerate(pts):
            if (j-i)%n in (0,1,n-2,n-1):
                continue
            q1=pts[(j+1)%n]
            if min(q[0],q1[0])-5>p[0] or max(q[0],q1[0])+5<p[0]:
                continue
            if min(q[1],q1[1])-5>p[1] or max(q[1],q1[1])+5<p[1]:
                continue
            edge=LineString((q,q1))
            pt=Point(p)
            foot=edge.interpolate(edge.project(pt))
            length=foot.distance(pt)
            if not .001<length<.46*PX:
                continue
            dx,dy=foot.x-p[0],foot.y-p[1]
            cut=LineString(((p[0]-dx*.1,p[1]-dy*.1),(foot.x+dx*.1,foot.y+dy*.1)))
            if not a.contains(cut.interpolate(.5,normalized=True)):
                continue
            pieces=sorted([g for g in get_parts(split(a,cut)) if g.area>.005],key=lambda g:g.area)
            if len(pieces)!=2:
                continue
            chip=pieces[0]
            if not .35*PX**2<chip.area<.22*a.area or chip.length<max(3.3*PX,9*length):
                continue
            x0,y0,x1,y1=chip.bounds
            if max(x1-x0,y1-y0)>7*PX or y0<a.bounds[3]-7*PX:
                continue
            if any(g.intersection(chip).area>.8*min(g.area,chip.area) for g in seen):
                continue
            seen.append(chip)
            yield chip


def pairs(paths,lines,names):
    for i,(a,n) in enumerate(zip(paths,names,strict=True)):
        if a.geom_type!="Polygon":
            continue
        tabs=[]
        if n in ("横折","横折钩"):
            tabs.extend(("横下附笔",g) for g in lowered_caps(a))
            tabs.extend(("竖脚重复",g) for g in shoulder_tabs(a))
        if n in ("撇","平撇"):
            tabs.extend(("撇头细枝",g) for g in narrow_necks(a))
        for role,chip in tabs:
            for j,b in enumerate(paths):
                if i==j or chip.distance(b)>.25:
                    continue
                if role=="横下附笔" and names[j] not in ("撇","平撇"):
                    continue
                if role=="竖脚重复" and names[j] not in ("竖","竖钩"):
                    continue
                if role=="撇头细枝" and names[j] not in ("横折","横折钩","提","竖提"):
                    continue
                shared=chip.intersection(b).area/chip.area
                contact=chip.boundary.intersection(b.buffer(.35,quad_segs=2)).length
                # A duplicated tab is removed only for a proven second owner.
                if role=="竖脚重复" and shared<.95:
                    continue
                if role=="横下附笔":
                    if abs(chip.bounds[3]-b.bounds[3])>PX or Point(lines[j][0]).distance(chip)>4*PX:
                        continue
                if contact<max(.82*PX,.17*chip.length):
                    continue
                yield Swap(role,i,j,chip,contact+shared*chip.length)


def corrected_line(raw,poly,*,downward=False):
    if downward:
        axes=bands(poly,True)
        if axes:
            band=axes[0]
            x=(band.low+band.high)/2
            y=band.lo+2
            prefix=[p for p in raw if p[1]>band.hi]
            if prefix and abs(prefix[-1][0]-x)<.38*band.width:
                candidate=prefix+[[x,band.hi],[x,y]]
                if LineString(candidate).difference(poly).length<.01:
                    return candidate
    line=LineString(raw)
    if line.difference(poly).length<=.01:
        return raw
    options=[p for p in get_parts(line.intersection(poly.buffer(-1.3))) if p.geom_type=="LineString"]
    best=max(options,key=lambda p:p.length,default=None)
    if not best or best.length<.37*line.length:
        return None
    return [list(p) for p in best.coords]


def generate(glyph,names):
    shapes = [shape(parse(s)) for s in glyph["strokes"]]
    result=[]
    for x in sorted(pairs(shapes,glyph["medians"],names),key=lambda t:-t.value):
        i,j=x.giver,x.taker
        a,b=shapes[i],shapes[j]
        z=single(a.difference(x.chip))
        w=single(b.union(x.chip))
        if z is None or w is None or a.union(b).symmetric_difference(z.union(w)).area>.01:
            continue
        strokes=list(glyph["strokes"])
        medians=list(glyph["medians"])
        for idx,old,patch in ((i,a,z),(j,b,w)):
            if old.symmetric_difference(patch).area<.001:
                continue
            strokes[idx]=outline(patch)
            medians[idx]=corrected_line(medians[idx],patch,
                downward=(x.name=="竖脚重复" and idx==i))
        if medians[i] is None or medians[j] is None:
            continue
        result.append((x,dict(glyph,strokes=strokes,medians=medians)))
    return result
