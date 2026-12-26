"""Finish a diagonal whose covered component includes more than a single side."""
from itertools import combinations
from shapely.geometry import Polygon,Point,LineString
from shapely.ops import substring,unary_union
from shapely import get_coordinates

from draft_shapes7_geometry import PX,scope,single,dist,dot,unit,produce,straight_median
from draft_ownership_geometry import parse,shape


def bridge(a,covered):
    """Reconnect two stable exterior tangents with a buried notch between them."""
    contour=LineString(a.exterior.coords)
    pts=list(a.exterior.simplify(.08).coords)[:-1]
    n=len(pts)
    for ix,p in enumerate(pts):
        if covered.distance(Point(p))>.6*PX:continue
        if dist(pts[ix-1],p)<1.3*PX:continue
        for jx in range(ix+2,min(ix+16,ix+n-2)):
            q=pts[jx%n]
            if not 1.2*PX<dist(p,q)<13*PX:continue
            if dist(q,pts[(jx+1)%n])<1.3*PX:continue
            ratio=unit(p,q)
            if min(dot(unit(pts[ix-1],p),ratio),dot(unit(q,pts[(jx+1)%n]),ratio))<.971:
                continue
            t,s=contour.project(Point(p)),contour.project(Point(q))
            if s<=t:
                rest=list(substring(contour,s,t).coords)
            else:
                rest=list(substring(contour,s,contour.length).coords)+list(substring(contour,0,t).coords)[1:]
            if len(rest)<3:continue
            closed=Polygon(rest)
            if not closed.is_valid:continue
            role=closed.symmetric_difference(a)
            if not .24*PX**2<role.area<min(10.2*PX**2,.145*a.area):continue
            if role.difference(covered).area>.005:continue
            yield role,closed


def clean_tip(a,b,axis):
    """Inspect a tiny hairline at a curve junction, bounded by an adjacent root."""
    vv=list(a.exterior.simplify(.58).coords)[:-1]
    n=len(vv)
    for i,p in enumerate(vv):
        before,after=vv[i-1],vv[(i+1)%n]
        if min(dist(p,before),dist(p,after))<.45*PX:continue
        if dot(unit(p,before),unit(p,after))<.957:continue
        if Point(p).distance(b)>.06:continue
        shorter,longer=sorted((before,after),key=lambda q:dist(p,q))
        axis1=LineString([p,longer])
        nearest=axis1.interpolate(axis1.project(Point(shorter)))
        if not .002*PX<nearest.distance(Point(shorter))<.43*PX:continue
        u,v=unit(shorter,nearest.coords[0])
        triangle=Polygon([p,shorter,(nearest.x+u,nearest.y+v)])
        if triangle.intersects(axis):continue
        loss=single(a.intersection(triangle))
        if loss is None or loss.area>.59*PX**2:continue
        yield loss,a.difference(triangle),b.union(loss)


def cusps(a,b,axis,owner):
    """The concave inner corner at a branching point lies inside the other pen."""
    ring=list(a.exterior.simplify(.06).coords)[:-1]
    n=len(ring)
    for i,p in enumerate(ring):
        if Point(p).distance(b)>.005:continue
        x,y=ring[i-1],ring[(i+1)%n]
        if min(dist(p,x),dist(p,y))<.55*PX:continue
        if max(dist(p,x),dist(p,y))>5.5*PX:continue
        if dot(unit(p,x),unit(p,y))<.45:continue
        chip=Polygon([p,x,y])
        if not .17*PX**2<chip.area<min(.075*a.area,9*PX**2):continue
        if chip.intersection(a).area>.005:continue
        if chip.difference(b).area>.008:continue
        if Point(p).distance(Point(axis.coords[0]))>4.8*PX:continue
        if axis.intersection(chip).length>.05:continue
        yield chip,a.union(chip),b
        yield chip,a.union(chip),b.difference(chip)


def reshape(labels,paths,axes):
    for i,a in enumerate(paths):
        if a.geom_type!="Polygon" or labels[i] not in ("撇","平撇","横撇","撇折","捺","点"):continue
        nearby={j:b for j,b in enumerate(paths) if j!=i and b.geom_type=="Polygon" and b.distance(a)<.01}
        if not nearby:continue
        cover=unary_union(list(nearby.values()))
        for patch,aa in bridge(a,cover):
            support={j:b for j,b in nearby.items() if b.intersection(patch).area>.002}
            if not 1<=len(support)<=3:continue
            j=next(iter(support))
            yield i,j,"依被遮两边继续斜缘",patch,{i:aa,**support}
        for j,b in nearby.items():
            if labels[i] in ("撇","平撇") and labels[j] in ("捺","点"):
                for patch,aa,bb in cusps(a,b,axes[i],axes[j]):
                    yield i,j,"合拢撇根与捺根之间的内凹尖角",patch,{i:aa,j:bb}
            for patch,aa,bb in clean_tip(a,b,axes[i]):
                yield i,j,"沿邻笔侧缘收回极薄边",patch,{i:aa,j:bb}


def generate(g,labels):
    for sites,alt in produce(g,labels,reshape):
        i=sites[0]["owner"]-1
        if len(sites)>1 and labels[i]=="撇" and g["strokes"][i]!=alt["strokes"][i]:
            corrected=shape(parse(alt["strokes"][i]))
            alt["medians"][i]=straight_median(g["medians"][i],corrected,sites[0]["center"])
        yield sites,alt


if __name__=="__main__":
    from draft_shapes7_scan import build
    build(generate,"flank","flanks","side")
