"""Alternative proposal source for side shoulders, X cuts, and touching dot ends.

Operate strictly on deposited contours. Expose edits as separate proposals.
Stroke identities, orientation and local supports are measured in y-up space.
"""
from __future__ import annotations

from shapely import get_parts
from shapely.geometry import Polygon, LineString, box, Point
from shapely.ops import unary_union

from draft_ownership_geometry import single, outline, corrected_line
from draft_shapes2_geometry import Repair, shape, parse, PX, dist
from draft_junctions import bands


def polygons(region):
    for p in get_parts(region):
        if p.geom_type=="Polygon" and p.area>.005:
            yield p


def correction(kind,i,j,patch,mode="transfer"):
    x0,y0,x1,y1=patch.bounds
    return Repair(kind,i,j,patch,dict(action=mode,center=list(patch.centroid.coords[0]),
                area=patch.area,length=max(x1-x0,y1-y0),
                depth=min(x1-x0,y1-y0)),patch.area)


def edges(a,vertical):
    axis=int(vertical)
    pts=list(a.exterior.simplify(.11).coords)
    for p,q in zip(pts,pts[1:]):
        length=abs(p[axis]-q[axis])
        if length<2.25*PX or abs(p[1-axis]-q[1-axis])>.05:
            continue
        yield p[1-axis],min(p[axis],q[axis]),max(p[axis],q[axis])


def shaft_boundary(a,line,vertical):
    """Pair longest runs straddling a straight median, even across a gap."""
    ax=int(vertical)
    if not line.is_simple:
        return
    d0=line.bounds[1-ax]
    d1=line.bounds[3-ax]
    if d1-d0>1.55*PX:
        return
    center=.5*(d0+d1)
    slopes=list(edges(a,vertical))
    sides=[]
    for sign in (-1,1):
        lengths={}
        for x,t,h in slopes:
            if .5*PX < sign*(x-center) < 4.5*PX:
                lengths[x]=lengths.get(x,0)+h-t
        if not lengths:
            return
        X=max(lengths,key=lengths.get)
        if lengths[X]<.19*line.length:
            return
        sides.append(X)
    if abs(.5*sum(sides)-center)>.51*PX:
        return
    return sides


def axial_contacts(i,paths,axes,labels):
    a=paths[i]
    vertical=labels[i]=="竖"
    if not vertical and labels[i]!="横":
        return
    sides=shaft_boundary(a,axes[i],vertical)
    if not sides:
        return
    axis=int(vertical)
    head,base=a.bounds[axis+2],a.bounds[axis]
    v0,v1=sides
    low=base+.9*PX
    high=head-1.35*PX
    if high-low<7.2*PX:
        return
    band=box(v0,low,v1,high) if vertical else box(low,v0,high,v1)
    # Recover an interrupted shaft only under material from another stroke.
    for patch in polygons(band.difference(a)):
        lo,hi=patch.bounds[axis],patch.bounds[axis+2]
        if lo<=low+.05 or hi>=high-.05:
            continue
        if not .27*PX**2<patch.area<.095*a.area or hi-lo>7*PX:
            continue
        for j,b in enumerate(paths):
            if j!=i and not patch.distance(b) and patch.difference(b).area<.004:
                yield correction("贯穿段补边",i,j,patch,"restore")
                break
    clipped=a.intersection(box(-300,low,1500,high) if vertical else box(low,-300,high,1500))
    for patch in polygons(clipped.difference(band)):
        lo,hi=patch.bounds[axis],patch.bounds[axis+2]
        if lo<=low+.05 or hi>=high-.05:
            continue
        if not .19*PX**2<patch.area<.12*a.area or hi-lo>25*PX:
            continue
        thickness=patch.bounds[3-axis]-patch.bounds[1-axis]
        if thickness>.91*(v1-v0) or patch.intersection(axes[i]).length>.01:
            continue
        for j,b in enumerate(paths):
            if i==j or patch.distance(b)>.03 or b.geom_type!="Polygon":
                continue
            coverage=patch.intersection(b).area/patch.area
            matching=patch.boundary.intersection(b.buffer(.18,quad_segs=2)).length
            if coverage<.99:
                if matching < .30*patch.length:
                    continue
                if vertical and labels[j] not in ("撇","平撇","点","捺"):
                    continue
                if not vertical and labels[j] not in ("竖","竖钩","竖弯钩","撇","平撇","捺"):
                    continue
                if patch.distance(Point(axes[j].coords[0]))>4*PX:
                    continue
            yield correction("直笔附肩",i,j,patch)
            break


def point_caps(i,j,paths,axes):
    """A point grows a second, angular lobe into the rising end of a fold."""
    a,b=paths[i],paths[j]
    if a.distance(b)>.2 or b.area<1.45*a.area:
        return
    l,bot,r,top=a.bounds
    x,y,X,Y=b.bounds
    if top<Y+1.6*PX or not 1.2*PX<Y-bot<5.5*PX or r<X-6.8*PX or r>X+1.3*PX:
        return
    if top-bot>13*PX or r-l>10*PX:
        return
    if a.boundary.intersection(b.buffer(.4,quad_segs=2)).length<1.18*PX:
        return
    # The shoulder begins at a narrow waist before the hidden cap fans out.
    rows=[]
    for n in range(2,31):
        h=Y+(n-16)*.085*PX
        if h<bot+1.35*PX or h>top-2.15*PX:
            continue
        cross=a.intersection(LineString([(l-1,h),(r+1,h)]))
        if cross.geom_type!="LineString" or cross.is_empty:
            continue
        rows.append((cross.length,h))
    if len(rows)<6:
        return
    width,height=min(rows)
    if width>2.55*PX or max(x for x,h in rows if h<=height)<1.32*width:
        return
    chip=single(a.intersection(box(l-1,bot-1,r+1,height)))
    if chip is None or not .14*a.area < chip.area < .65*a.area:
        return
    if len(list(chip.exterior.simplify(.3).coords))<4:
        return
    if chip.boundary.intersection(b.buffer(.2,quad_segs=2)).length<1.3*PX:
        return
    yield correction("点尾粘折肩",i,j,chip)


def corner_shoulder(i,j,paths,axes):
    """A right-going frame shoulder is carried on a preceding stem's side."""
    a,b=paths[i],paths[j]
    if a.distance(b)>.05 or a.geom_type!="Polygon" or b.geom_type!="Polygon":
        return
    l,bot,r,top=a.bounds
    left,low,right,high=b.bounds
    if right-left<5.2*PX or high-low<4*PX:
        return
    # Estimate the roof from the horizontal first segment of the second stroke.
    if abs(axes[j].coords[0][1]-high)>6.1*PX:
        return
    plane=axes[j].coords[0][1]
    for band in bands(a,True):
        x=band.high
        if abs(x-left)>1.4*PX or not x+.65*PX<r:
            continue
        if not band.lo-3*PX<=plane<=band.hi+4*PX:
            continue
        for chip in polygons(a.intersection(box(x,bot-1,r+1,top+1))):
            x0,y0,x1,y1=chip.bounds
            if abs(x0-x)>.04 or not .86*PX<x1-x<5.9*PX:
                continue
            if not .54*PX**2<chip.area<.19*a.area or y1-y0>5.8*PX:
                continue
            if not y0-1.3*PX < plane < y1+1.3*PX:
                continue
            if chip.boundary.intersection(b.buffer(.22,quad_segs=2)).length<max(.9*PX,.20*chip.length):
                continue
            if Point(axes[j].coords[0]).distance(chip)>1.3*PX:
                continue
            # Reject a detached top cap that really belongs to the vertical.
            if y1>top-.25*PX or chip.distance(b)>.03:
                continue
            yield correction("竖侧误挂折头",i,j,chip)


def candidates(paths,mm,names):
    lines=[LineString(m) for m in mm]
    for i,a in enumerate(paths):
        if a.geom_type!="Polygon":
            continue
        yield from axial_contacts(i,paths,lines,names)
        for j,b in enumerate(paths):
            if i==j or b.geom_type!="Polygon" or names[j] not in ("横折","横折钩"):
                continue
            if names[i] in ("点","平点"):
                yield from point_caps(i,j,paths,lines)
            elif names[i] in ("横折","竖"):
                yield from corner_shoulder(i,j,paths,lines)


def generate(g,names):
    paths=[shape(parse(s)) for s in g["strokes"]]
    events=sorted(candidates(paths,g["medians"],names),key=lambda e:-e.priority)
    if not events:
        return
    mm=list(g["medians"])
    local=list(paths)
    chosen=[]
    for event in events:
        i,j=event.owner,event.neighbor
        a,b=local[i],local[j]
        chip=event.part
        if any(e.part.intersection(chip).area>.01 for e in chosen):
            continue
        if event.evidence["action"]=="restore":
            z,w=single(a.union(chip)),b
        else:
            z,w=single(a.difference(chip)),single(b.union(chip))
        if z is None or w is None or a.union(b).symmetric_difference(z.union(w)).area>.01:
            continue
        if a.symmetric_difference(z).area<.02:
            continue
        updated=corrected_line(mm[i],z)
        if not updated or LineString(mm[j]).difference(w).length>.015:
            continue
        if not LineString(updated).is_simple:
            continue
        local[i],local[j]=z,w
        mm[i]=updated
        chosen.append(event)
    if chosen:
        ss=list(g["strokes"])
        affected={k for e in chosen for k in (e.owner,e.neighbor)}
        for k in affected:
            if paths[k].symmetric_difference(local[k]).area>.002:
                ss[k]=outline(local[k])
        before=unary_union([paths[k] for k in affected])
        after=unary_union([shape(parse(ss[k])) for k in affected])
        if before.symmetric_difference(after).area<.01:
            yield chosen,dict(g,strokes=ss,medians=mm)
