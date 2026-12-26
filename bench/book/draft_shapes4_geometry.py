"""Unscored stroke-local alternatives for a ledge, a notch and a side tab.

No audit module, glyph ID, queue, historical score or final decision enters
the edit. All geometry and axes are in source coordinates (y up).
"""
from dataclasses import dataclass
from shapely.geometry import LineString, Polygon, Point
from shapely.ops import unary_union
from draft_ownership_geometry import single, corrected_line, parse, shape, outline, PX
from draft_shapes2_geometry import dist, project, unit, dot
from draft_shapes2_detail import generate as main_flank
from draft_shapes3_geometry import mended_line


def adjacent_flanks(a):
    """A short sloping seam whose outer supports continue past the same chord."""
    vv=list(a.exterior.simplify(.08).coords)[:-1]
    n=len(vv)
    for i,p in enumerate(vv):
        before=vv[i-1]
        if dist(before,p)<.78*PX:
            continue
        for steps in range(2,min(n-2,11)):
            j=i+steps
            q=vv[j%n]
            after=vv[(j+1)%n]
            span=dist(p,q)
            if not .12*PX<span<8.8*PX or dist(q,after)<.73*PX:
                continue
            t=unit(p,q)
            a1=dot(unit(before,p),t)
            b1=dot(unit(q,after),t)
            if min(a1,b1)<.77 or max(a1,b1)<.96:
                continue
            chain=[vv[k%n] for k in range(i,j+1)]
            coords=[project(x,p,t) for x in chain[1:-1]]
            depth=max(abs(h)for w,h in coords)
            if not .35*PX<depth<7.3*PX:
                continue
            piece=Polygon(chain)
            if not piece.is_valid or not .025*PX**2<piece.area<.12*a.area:
                continue
            area=a.intersection(piece).area
            if area<.001:
                yield piece,"gap"
            elif abs(area-piece.area)<.001:
                yield piece,"tab"


def covered_corner(a,b):
    """Only a cap actually duplicated in the neighboring stroke can be removed."""
    overlap=single(a.intersection(b))
    if overlap is None or not .02*PX**2<overlap.area<.117*a.area:
        return
    x,y,X,Y=overlap.bounds
    if max(X-x,Y-y)>5.8*PX:
        return
    head=a.bounds[3]
    if Y<head-1.2*PX and y>a.bounds[1]+1.2*PX:
        return
    yield overlap


def seam_events(strokes,paths,axes):
    for i,a in enumerate(paths):
        if a.geom_type!="Polygon":
            continue
        for j,b in enumerate(paths):
            if i==j or b.geom_type!="Polygon" or a.distance(b)>.03:
                continue
            if strokes[i] in ("竖","点","撇","横折","横钩","平撇"):
                for part in covered_corner(a,b):
                    yield i,j,"接触端去重",part,"trim"
        for island,role in adjacent_flanks(a):
            for j,b in enumerate(paths):
                if i==j or b.geom_type!="Polygon" or b.distance(island)>.02:
                    continue
                if role=="gap":
                    if island.difference(b).area>.002:continue
                    yield i,j,"恢复连续边缘",island,"restore"
                    if island.intersection(axes[j]).length<.08*PX:
                        yield j,i,"填回相邻笔的交口",island,"transfer"
                else:
                    if island.intersection(axes[i]).length>.12*PX:continue
                    support=island.boundary.intersection(b.buffer(.12)).length
                    if support<max(.37*PX,.25*island.length):continue
                    yield i,j,"截去接缝附尖",island,"transfer"


def generate(g,labels):
    before=[shape(parse(s)) for s in g["strokes"]]
    axes=[LineString(m) for m in g["medians"]]
    seen=set()
    for rows,edited in main_flank(g,labels):
        sites=[dict(owner=s.owner+1,neighbor=s.neighbor+1,kind=s.kind,
                    area=s.part.area,center=s.evidence["center"],
                    extent=max(165,1.72*s.evidence["length"])) for s in rows]
        seen.add(tuple(edited["strokes"]))
        yield sites,edited
    for i,j,name,part,action in seam_events(labels,before,axes):
        a,b=before[i],before[j]
        aa=single(a.union(part) if action=="restore" else a.difference(part))
        bb=single(b.union(part)) if action=="transfer" else b
        if aa is None or bb is None:
            continue
        union=a.union(b)
        if aa.union(bb).symmetric_difference(union).area>.01:
            continue
        if a.symmetric_difference(aa).area<.01:continue
        m=mended_line(g["medians"][i],aa,part)
        if not m or LineString(m).length<.83*axes[i].length:
            continue
        if not LineString(m).is_simple or LineString(m).difference(aa).length>.01:
            continue
        if axes[j].difference(bb).length>.01:
            continue
        mm=list(g["medians"])
        mm[i]=m
        ss=list(g["strokes"])
        ss[i]=outline(aa)
        if b.symmetric_difference(bb).area>.002:
            ss[j]=outline(bb)
        key=tuple(ss)
        if key in seen:continue
        if unary_union([shape(parse(ss[k])) for k in (i,j)]).symmetric_difference(union).area>.01:
            continue
        seen.add(key)
        x,y,X,Y=part.bounds
        yield [dict(owner=i+1,neighbor=j+1,kind=name,
                area=part.area,center=list(part.centroid.coords[0]),
                extent=max(165,1.72*max(X-x,Y-y)))],dict(g,strokes=ss,medians=mm)
