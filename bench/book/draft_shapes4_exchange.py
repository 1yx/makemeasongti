"""Contacts with two hidden ends, or a third stroke supplying buried ink.

Only local, unlabelled contour operations and stroke classes are used.
No candidate is adopted here. Outline and axis consistency are necessary
for a proposal, not evidence of its eventual acceptance.
"""
from itertools import combinations
from shapely import get_coordinates
from shapely.geometry import box,Polygon,Point,LineString
from shapely.ops import unary_union,split
from draft_ownership_geometry import bands, single, shape, parse, outline, corrected_line, PX
from draft_shapes2_detail import polygons,edges,shaft_boundary
from draft_shapes3_geometry import scope,mended_line
from draft_shapes2_geometry import dist, unit, dot, project
from draft_shapes4_geometry import adjacent_flanks
from draft_shapes4_extra import contiguous


def direct_boundary(a,b):
    """Replace an interlocked short seam by the chord across exposed ink."""
    shared=a.intersection(b)
    region=single(a.union(b))
    if region is None or scope(shared)>8.7*PX or shared.area>5.*PX**2:
        return
    endpoints=get_coordinates(a.boundary.intersection(b.boundary))
    terminal=[tuple(p) for p in endpoints if Point(p).distance(region.exterior)<.01]
    if len(terminal)<2 or len(terminal)>30:return
    width,p,q=max((dist(p,q),p,q) for p,q in combinations(terminal,2))
    if not .25*PX<width<7.8*PX:return
    ux,uy=unit(p,q)
    cut=LineString([(p[0]-.25*ux,p[1]-.25*uy),(q[0]+.25*ux,q[1]+.25*uy)])
    ab=list(polygons(split(region,cut)))
    if len(ab)!=2:return
    u,v=ab
    if u.intersection(a).area < v.intersection(a).area:u,v=v,u
    first=a.symmetric_difference(u)
    second=b.symmetric_difference(v)
    if first.area>.16*a.area or second.area>.16*b.area:return
    chip=first.union(second)
    if not .036*PX**2<chip.area<9.5*PX**2:return
    if scope(chip)>10.4*PX or chip.is_empty:return
    if chip.difference(shared).area<.018*PX**2:return
    yield chip,u,v


def flank_patches(a):
    """Find a buried discontinuity whose neighbors support the same tangent."""
    vv=list(a.exterior.simplify(.07).coords)[:-1]
    n=len(vv)
    for i,p in enumerate(vv):
        first=vv[i-1]
        if dist(first,p)<.71*PX:continue
        for j in range(i+2,min(i+11,i+n-2)):
            q=vv[j%n]
            last=vv[(j+1)%n]
            if dist(q,last)<.66*PX:continue
            if not .065*PX<dist(p,q)<12.5*PX:continue
            chord=unit(p,q)
            if min(dot(unit(first,p),chord),dot(unit(q,last),chord))<.915:continue
            seq=[vv[m%n] for m in range(i,j+1)]
            if max(abs(project(x,p,chord)[1]) for x in seq[1:-1])<.40*PX:continue
            chip=Polygon(seq)
            if not chip.is_valid or not .012*PX**2<chip.area<.14*a.area:continue
            outer=chip.difference(a)
            if outer.area<.005:yield "tab",chip
            elif outer.area>chip.area-.005:yield "notch",chip


def band_at(a,mid):
    """Take a left and right side near a specific straight upright."""
    left,right=[],[]
    for x,v,w in edges(a,True):
        if .75*PX<abs(x-mid)<4.8*PX:
            (left if x<mid else right).append((w-v,x))
    if not left or not right:return
    x,X=max(left)[1],max(right)[1]
    if abs((x+X)*.5-mid)>.9*PX:return
    return x,X


def tripod(i,a,axis,paths,axes,names):
    """Continue a thin upright through shoulders supplied by different pens."""
    if names[i]!="竖" or axis.bounds[2]-axis.bounds[0]>2*PX:return
    support=band_at(a,.5*(axis.bounds[2]+axis.bounds[0]))
    if not support:return
    x,X=support
    y,Y=a.bounds[1],a.bounds[3]
    tube=box(x,y,X,Y)
    fringe=tuple(k for k,b in enumerate(paths) if k!=i and b.distance(a)<.03 and b.distance(tube)<.03)
    if len(fringe)<2:return
    for chip in polygons(tube.difference(a)):
        if chip.bounds[1]<y+.01 or chip.bounds[3]>Y-.01:continue
        if not .5*PX**2<chip.area<.14*a.area or scope(chip)>17*PX:continue
        at=[j for j in fringe if paths[j].intersection(chip).area>.03]
        if len(at)<2:continue
        if chip.difference(unary_union([paths[j] for j in at])).area>.003:continue
        aa=a.union(chip)
        for j in at:
            if names[j] not in ("撇","平撇","点","捺"):continue
            b=paths[j]
            yield i,j,"三笔交会补齐竖缘",chip,{i:aa,**{k:paths[k] for k in at}}
            yield i,j,"三笔交会续竖分撇",chip,{i:aa,**{k:paths[k] for k in at},j:b.difference(tube)}


def continuation(a,b,chip,axis):
    """Fill any remaining concave area in the same vertical near the crossing."""
    ab=a.union(b)
    x,y,X,Y=chip.bounds
    for aux,role in adjacent_flanks(b):
        if role!="gap" or aux.distance(chip)>.07 or aux.difference(a).area>.01:continue
        yield b.union(aux)
    for side,l,r in edges(b,True):
        if not x-1.0*PX<side<X+1*PX or l>Y+3*PX or r<y-6*PX:continue
        for sign in (1,-1):
            box1=box(side,y-5.5*PX,side+sign*3.3*PX,Y+1.2*PX)
            for slot in polygons(ab.intersection(box1).difference(b)):
                if slot.distance(chip)>.045 or slot.area>.085*b.area or slot.area<.08*PX**2:continue
                if slot.bounds[1]<=box1.bounds[1]+.01 or slot.bounds[3]>=box1.bounds[3]-.01:continue
                if sign>0 and slot.bounds[2]>=box1.bounds[2]-.01:continue
                if sign<0 and slot.bounds[0]<=box1.bounds[0]+.01:continue
                yield b.union(slot)


def side_seam(i,a,part,region,paths,axes,names):
    """Separate a flag under a bar where a shaft and a diagonal start together."""
    for j,b in enumerate(paths):
        if i==j or names[j] not in ("竖","竖钩"):continue
        if part.distance(b)>.035:continue
        x0,y0,x1,y1=part.bounds
        middle=axes[j].coords[0][0]
        for u,v,w in edges(b,True):
            if not 1*PX < middle-u < 4.2*PX or w<y0-7*PX or v>y1:continue
            if not x0+.40*PX<u<x1-.40*PX:continue
            right=part.intersection(box(u,y0-1,x1+1,y1+1))
            left=part.difference(right)
            if not contiguous(right,b):continue
            for k,c in enumerate(paths):
                if k in (i,j) or names[k] not in ("撇","平撇","点","捺"):continue
                if not contiguous(left,c):continue
                aa=a.difference(part)
                bb=b.union(right)
                cc=c.union(left)
                yield i,j,"按竖身左缘分横下两笔",part,{i:aa,j:bb,k:cc}
                aa_ink=unary_union([a,b,c])
                frame=box(u,y0-5*PX,u+2*(middle-u),y1)
                fill=frame.intersection(aa_ink)
                yield i,j,"恢复横下竖撇交会",part,{i:aa,j:bb.union(fill),k:cc.difference(frame)}


def proposals(names,paths,axes):
    for i,a in enumerate(paths):
        if a.geom_type!="Polygon":continue
        yield from tripod(i,a,axes[i],paths,axes,names)
        for j,b in enumerate(paths):
            if j>=i or b.geom_type!="Polygon" or not a.intersects(b):continue
            for chip,p,q in direct_boundary(a,b):
                yield i,j,"沿外露边缘两端接回内缝",chip,{i:p,j:q}
        for mode,chip in flank_patches(a):
            if mode=="tab" and names[i] in ("横","横钩"):
                yield from side_seam(i,a,chip,a,paths,axes,names)
            for j,b in enumerate(paths):
                if j==i or b.geom_type!="Polygon" or not contiguous(chip,b):continue
                if mode=="notch":
                    if chip.difference(b).area>.001:continue
                    yield i,j,"补平肩口凹角",chip,{i:a.union(chip),j:b.difference(chip)}
                else:
                    if chip.intersection(axes[i]).length>.16*PX:continue
                    aa,bb=a.difference(chip),b.union(chip)
                    yield i,j,"沿两段外侧相切边回收尖丝",chip,{i:aa,j:bb}
                    if names[j] in ("竖弯钩","竖","竖钩"):
                        poly=single(bb)
                        if poly is not None:
                            for v in continuation(aa,poly,chip,axes[j]):
                                yield i,j,"接平横缘并续回竖身",chip,{i:aa,j:v}


def produce(g,names,source):
    before=[shape(parse(s)) for s in g["strokes"]]
    axes=[LineString(m)for m in g["medians"]]
    seen=set()
    for i,j,name,part,edits in source(names,before,axes):
        patches={k:single(v)for k,v in edits.items()}
        if any(p is None for p in patches.values()):continue
        union=unary_union([before[k] for k in patches])
        if unary_union(list(patches.values())).symmetric_difference(union).area>.01:continue
        mm=list(g["medians"])
        ss=list(g["strokes"])
        good=True
        for k,obj in patches.items():
            if before[k].symmetric_difference(obj).area<.001:continue
            m=mended_line(mm[k],obj,part)
            if not m or LineString(m).length<.67*axes[k].length:
                good=False
                break
            if not LineString(m).is_simple or LineString(m).difference(obj).length>.01:
                good=False
                break
            mm[k],ss[k]=m,outline(obj)
        if not good:continue
        key=tuple(ss)
        if key in seen or tuple(g["strokes"])==key:continue
        if unary_union([shape(parse(ss[k])) for k in edits]).symmetric_difference(union).area>.01:
            continue
        seen.add(key)
        center=list(part.centroid.coords[0])
        yield [dict(owner=i+1,neighbor=k+1,kind=name,
                area=part.area,center=center,extent=max(165,1.72*scope(part)))
                for k in edits if k!=i],dict(g,strokes=ss,medians=mm)


def generate(g,names):
    yield from produce(g,names,proposals)
