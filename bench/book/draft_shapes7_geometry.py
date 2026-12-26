"""Local proposals from visible flanks only.

Interpolate a covered side between its two contacts, extend a straight stem
to its shoulder, or return a narrow spur to a touching stroke. Every option
preserves the participating ink. No labels, audit results or character IDs
are used for naming a preferred option or authorizing it.
"""
from itertools import combinations
from math import hypot
from shapely.geometry import Polygon,LineString,Point,box
from shapely.ops import unary_union,linemerge,split,substring
from shapely import get_parts,get_coordinates

from draft_ownership_geometry import PX,single
from draft_shapes2_detail import edges,polygons
from draft_shapes3_geometry import scope
from draft_shapes4_exchange import produce
from draft_shapes2_geometry import unit,dist,dot


def bends(a,b):
    """Join the two flanks on the same side of a diagonal through another stroke."""
    if a.intersection(b).area<.42*PX**2:return
    line=LineString(a.exterior.coords)
    clipped=line.intersection(b.buffer(.001))
    if clipped.is_empty:return
    spans=[x for x in get_parts(clipped)if x.geom_type=="LineString"]
    if len(spans)>1:
        spans=[x for x in get_parts(linemerge(spans))if x.geom_type=="LineString"]
    for span in spans:
        points=list(span.coords)
        if len(points)<3: continue
        p,q=points[0],points[-1]
        if not 1.5*PX<dist(p,q)<10.*PX:continue
        if span.length>dist(p,q)*1.39:continue
        # The hidden side may briefly cross its proposed chord near one
        # endpoint. Rebuild the open remainder and close it by that chord.
        t=line.project(Point(p))
        s=line.project(Point(q))
        if s<=t:
            rest=list(substring(line,s,t).coords)
        else:
            rest=list(substring(line,s,line.length).coords)+list(substring(line,0,t).coords)[1:]
        if len(rest)<3:continue
        recovered=Polygon(rest)
        if not recovered.is_valid:continue
        chip=a.symmetric_difference(recovered)
        if not .055*PX**2<chip.area<min(9*PX**2,.125*a.area):continue
        if chip.difference(b).area>.01:continue
        vec=unit(p,q)
        oblique=abs(vec[0])>.27 and abs(vec[1])>.09
        if not oblique:continue
        # Continue the original side, with no visible new angle at either end.
        before=line.interpolate((t-1.45*PX)%line.length).coords[0]
        after=line.interpolate((s+1.45*PX)%line.length).coords[0]
        if min(dist(before,p),dist(q,after))<.06*PX:continue
        if min(dot(unit(before,p),vec),dot(vec,unit(q,after)))<.90:continue
        yield chip,recovered


def sidefill(a,b,mid):
    """A nib-shaped indent at the side of an otherwise straight upright."""
    if mid.bounds[2]-mid.bounds[0]>1.1*PX:return
    center=(mid.bounds[0]+mid.bounds[2])/2
    x0,y0,x1,y1=a.bounds
    for x,low,high in edges(a,True):
        if not .6*PX<abs(x-center)<4.6*PX:continue
        if high-low<max(2.9*PX,.14*(y1-y0)):continue
        bound=box(min(x,center),y0,max(x,center),y1)
        for chip in polygons(bound.difference(a)):
            if not .10*PX**2<chip.area<min(8.2*PX**2,.09*a.area):continue
            l,t,r,u=chip.bounds
            if r-l>2.25*PX or u-t>12*PX:continue
            if t<=y0+.03 or u>=y1-.03:continue
            if min(abs(u-low),abs(t-high))>.25*PX:continue
            if chip.difference(b).area>.006:continue
            if chip.distance(mid)<.14*PX:continue
            yield chip,a.union(chip)


def straight_through(i,a,axes,paths,labels):
    """Link aligned upright flanks through the change of two neighbors."""
    axis=axes[i]
    if axis.bounds[2]-axis.bounds[0]>.40*PX:return
    middle=axis.coords[0][0]
    supports=list(edges(a,True))
    for first,second in combinations(supports,2):
        (x,begin,lower),(X,upper,end)=sorted([first,second],key=lambda r:r[1])
        if abs(X-x)>.42*PX or not .4*PX<upper-lower<16*PX:continue
        if min(lower-begin,end-upper)<4*PX:continue
        if (x-middle)*(X-middle)<0 or not 1*PX<abs(x-middle)<4*PX:continue
        zone=Polygon([(x,lower),(X,upper),(middle,upper),(middle,lower)])
        chip=single(zone.difference(a))
        if chip is None or not .22*PX**2<chip.area<min(10.2*PX**2,.035*a.area):continue
        if chip.distance(axis)<.42*PX:continue
        peers={j:b for j,b in enumerate(paths) if i!=j and b.intersection(chip).area>.001}
        if not 1<=len(peers)<=3:continue
        if chip.difference(unary_union(list(peers.values()))).area>.012:continue
        aa=a.union(zone)
        for j,b in peers.items():
            if labels[j] not in ("撇","平撇","捺","点"):continue
            yield i,j,"接顺上下直边，移回斜笔根部",chip,{i:aa,**peers,j:b.difference(aa)}


def shoulder(a,b,mid):
    """Project a visible top shoulder only until it meets its own straight side."""
    center=mid.coords[0][0]
    for x,low,high in edges(a,True):
        if not .5*PX<x-center<4.1*PX:continue
        if not .2*PX<a.bounds[3]-high<8*PX:continue
        top=list(a.exterior.simplify(.05).coords)
        for p,q in zip(top,top[1:]):
            if p[0]>q[0]:p,q=q,p
            if p[0]>center or not center-.5*PX<q[0]<x-.25*PX:continue
            if q[0]-p[0]<1.7*PX or not 0<=p[1]-q[1]<(q[0]-p[0])*.68:continue
            if not high<q[1]<=a.bounds[3] or a.bounds[3]-p[1]>.04:continue
            height=q[1]+(q[1]-p[1])*(x-q[0])/(q[0]-p[0])
            if height<=high+.2*PX:continue
            region=Polygon([(center,high-1.25*PX),(x,high-1.25*PX),(x,height),q,(center,q[1])])
            if not region.is_valid:continue
            patch=single(region.difference(a))
            if patch is None or patch.difference(b).area>.015: continue
            if not .09*PX**2<patch.area<min(9*PX**2,.13*a.area):continue
            yield patch,a.union(region)


def sharp_slivers(a,b,axis):
    """An exposed notch tip and the neighboring stem define a narrow leftover."""
    vv=list(a.exterior.simplify(.02).coords)[:-1]
    n=len(vv)
    for i,tip in enumerate(vv):
        left,right=vv[i-1],vv[(i+1)%n]
        if min(dist(tip,left),dist(tip,right))<.52*PX:continue
        if dot(unit(tip,left),unit(tip,right))<.968:continue
        if Point(tip).distance(b)>.12:continue
        if Point(tip).distance(axis)<.40*PX:continue
        p,q=sorted((left,right),key=lambda p:dist(p,tip))
        side=LineString([tip,q])
        proj=side.interpolate(side.project(Point(p))).coords[0]
        if not .002*PX<dist(proj,p)<.55*PX:continue
        fragment=Polygon([tip,p,proj])
        if not .003*PX**2<fragment.area<min(.8*PX**2,.035*a.area):continue
        if fragment.difference(a).area>.01:continue
        if fragment.intersects(axis):continue
        if fragment.boundary.intersection(b.buffer(.1)).length<.25*fragment.length:continue
        # Split all the way through the neck to avoid double-precision islands.
        ux,uy=unit(p,proj)
        blade=LineString([(p[0]-.015*ux,p[1]-.015*uy),(proj[0]+.015*ux,proj[1]+.015*uy)])
        split_parts=sorted(polygons(split(a,blade)),key=lambda z:z.area)
        if len(split_parts)!=2:continue
        loss,body=split_parts
        if loss.symmetric_difference(fragment).area>.015:continue
        yield loss,body,b.union(loss)


def pairs(labels,paths,axes):
    for i,a in enumerate(paths):
        if a.geom_type!="Polygon":continue
        if labels[i]=="竖":
            yield from straight_through(i,a,axes,paths,labels)
        for j,b in enumerate(paths):
            if i==j or b.geom_type!="Polygon" or a.distance(b)>.02:continue
            if labels[i] in ("撇","横撇","平撇","捺","点"):
                for patch,aa in bends(a,b):
                    yield i,j,"续接交口两端的斜缘",patch,{i:aa,j:b}
            if labels[i] in ("竖","竖钩","竖弯钩") and labels[j] in ("平撇","撇","点","捺"):
                for patch,aa in shoulder(a,b,axes[i]):
                    yield i,j,"沿原墨斜肩延伸到直边",patch,{i:aa,j:b}
                for patch,aa in sidefill(a,b,axes[i]):
                    yield i,j,"续回直笔侧缘",patch,{i:aa,j:b}
                    yield i,j,"沿直边分开斜笔起端",patch,{i:aa,j:b.difference(aa)}
            if labels[i] in ("撇折","平撇","撇","横折","横撇","点"):
                for patch,aa,bb in sharp_slivers(a,b,axes[i]):
                    yield i,j,"归还贴边的细长笔尖",patch,{i:aa,j:bb}


def straight_median(old,base,part):
    line=LineString(old)
    center=line.project(Point(*part))
    if min(center,line.length-center)<4*PX:return old
    first=max(0,center-7.3*PX)
    last=min(line.length,center+7.3*PX)
    l=list(substring(line,0,first).coords)
    r=list(substring(line,last,line.length).coords)
    chord=LineString([l[-1],r[0]])
    if chord.length<.925*(last-first):return old
    cleaned=[list(v)for v in l+r]
    rebuilt=LineString(cleaned)
    if not rebuilt.is_simple or rebuilt.difference(base).length>.001:return old
    if rebuilt.hausdorff_distance(line)>1.7*PX:return old
    return cleaned


def generate(g,labels):
    yield from produce(g,labels,pairs)
