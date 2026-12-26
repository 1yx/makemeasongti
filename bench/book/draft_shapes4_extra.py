"""Local continuations across contacting strokes, no glyph/task/acceptance input.

A straight exposed side permits a short extension at a real contact. The
neighbor must cover or abut the transferred area. In a crossing the straight
shaft may cover the extension, which originally belonged to a second stroke.
Every generated edit is a proposal, requiring review of the entire contact.
"""
from shapely.geometry import box,Polygon,Point,LineString
from shapely.ops import unary_union
from draft_ownership_geometry import bands, single, shape, parse, outline, corrected_line, PX
from draft_shapes2_detail import polygons,edges,shaft_boundary
from draft_shapes3_geometry import scope, mended_line


def contiguous(part,b):
    if part.distance(b)>.03:return False
    if part.intersection(b).area>.60*part.area:return True
    return part.boundary.intersection(b.buffer(.15,quad_segs=2)).length>.17*part.length


def ledge(a,b,axis):
    """A tiny flat ledge hidden by an oblique pen, close to the upper shaft."""
    cap=single(a.intersection(b))
    if cap is None or not .01*PX**2<cap.area<2.3*PX**2 or scope(cap)>2.85*PX:
        return
    if Point(axis.coords[0]).distance(cap)>6.*PX:
        return
    x,y,X,Y=cap.bounds
    if x>a.bounds[0]+.1*PX or min(X-x,Y-y)<.055*PX:
        return
    yield "斜切竖左肩",cap,a.difference(cap),b


def shaft(a,b,axis,*,horizontal):
    """Narrow annexes and notches at a straight stem side."""
    sides=shaft_boundary(a,axis,not horizontal)
    if sides is None:
        return
    l,r=sides
    if horizontal:
        rod=box(-250,l,1400,r)
    else:
        rod=box(l,-250,r,1400)
    for part in polygons(a.difference(rod)):
        if not .08*PX**2<part.area<.14*a.area or scope(part)>11*PX:
            continue
        if part.intersection(axis).length>.22*PX or not contiguous(part,b):
            continue
        if not horizontal and part.bounds[3]>=a.bounds[3]-.25*PX:
            continue
        yield "轴向边线截去旁枝",part,a.difference(part),b.union(part)
    if horizontal:
        return
    # Recover the top of a vertical when an oblique nib took its shoulder.
    for part in polygons(b.intersection(rod)):
        if not .14*PX**2<part.area<.46*b.area or scope(part)>10*PX:
            continue
        if not contiguous(part,a):
            continue
        if part.bounds[3]>a.bounds[3]+8*PX or part.bounds[1]<a.bounds[1]-1.5*PX:
            continue
        yield "延长竖缘收回邻笔肩部",part,a.union(part),b.difference(part)
    # Interior notches may have a single oblique pen and a crossing bar.
    x,y,X,Y=a.bounds
    for gap in polygons(box(l,y,r,Y).difference(a)):
        if gap.bounds[1]<y+.1*PX or gap.bounds[3]>Y-.1*PX:
            continue
        if not .13*PX**2<gap.area<.12*a.area or scope(gap)>17*PX:
            continue
        for part in polygons(gap.intersection(b)):
            if part.area<.08*PX**2 or not contiguous(part,a):
                continue
            yield "恢复竖边共墨",part,a.union(part),b
            yield "恢复竖边并收回邻笔",part,a.union(part),b.difference(part)


def low_sweep(a,b):
    """Use a bar's exposed lower edge, even if its first point is a notch."""
    x,y,X,Y=a.bounds
    if X-x<5.3*PX:
        return
    for h,l,r in edges(a,False):
        if not .25*PX<h-y<5.2*PX or r-l<max(3*PX,.23*(X-x)):
            continue
        blade=box(x-1,y-1,X+1,h)
        for part in polygons(a.intersection(blade)):
            if not .06*PX**2<part.area<.15*a.area or scope(part)>9.9*PX:
                continue
            if not contiguous(part,b):
                continue
            yield "沿横下缘归还收笔",part,a.difference(part),b.union(part)


def crossing(a,b,axis):
    """Interpolate both exposed stem sides across any nearby overlap."""
    for support in bands(b,True):
        x,X=support.low,support.high
        if not 1.5*PX<X-x<8.6*PX:
            continue
        for h,p,q in edges(a,False):
            if q<x-8*PX or p>X+8*PX:
                continue
            # Continue the top or lower side of the crossing bar.
            for sign in (-1,+1):
                patch=box(x,h,X,h+sign*10*PX)
                for part in polygons(a.intersection(patch)):
                    if not .22*PX**2<part.area<.09*a.area or scope(part)>10*PX:
                        continue
                    if part.intersection(axis).length>.01 or not contiguous(part,b):
                        continue
                    if part.boundary.intersection(a.boundary).length<.30*part.length:
                        continue
                    yield "截回穿竖上方附角",part,a.difference(part),b.union(part)


def heal_stem(b,ink,part):
    """Restore the part of an axis-aligned stem already drawn in a crossing."""
    x,y,X,Y=part.bounds
    for band in bands(b,True):
        if not 1.9*PX<band.width<8.5*PX or band.hi-band.lo<3.5*PX:
            continue
        if band.high<x-.01 or band.low>X+.01:
            continue
        if not (band.lo-5*PX<Y and y<band.hi+5*PX):
            continue
        if not (b.bounds[1]<y and b.bounds[3]>Y):
            continue
        window=box(band.low,min(y-3.6*PX,band.hi),band.high,max(Y+3.6*PX,band.lo))
        for pad in polygons(window.intersection(ink).difference(b)):
            if pad.distance(part)>.04 or not .02*PX**2<pad.area<.10*b.area:
                continue
            if abs(pad.bounds[1]-window.bounds[1])<.05 or abs(pad.bounds[3]-window.bounds[3])<.05:
                continue
            yield b.union(pad)


def local(i,j,a,b,names,axes):
    if names[i]=="竖" and names[j] in ("横撇","平撇","撇"):
        yield from ledge(a,b,axes[i])
    if names[i] in ("竖","横"):
        yield from shaft(a,b,axes[i],horizontal=names[i]=="横")
    if names[i] in ("横","横钩") and names[j] in ("竖","竖钩","竖弯钩","撇","平撇"):
        yield from low_sweep(a,b)
        yield from crossing(a,b,axes[i])


def edits(before,axes,names):
    for i,a in enumerate(before):
        if a.geom_type!="Polygon":continue
        for j,b in enumerate(before):
            if i==j or b.geom_type!="Polygon" or a.distance(b)>.03:continue
            for name,part,aa,bb in local(i,j,a,b,names,axes):
                yield i,j,name,part,aa,bb
                if names[j] in ("竖","竖钩","竖弯钩"):
                    for z in heal_stem(bb,a.union(b),part):
                        yield i,j,name+"并贯通竖身",part,aa,z


def generate(g,names):
    before=[shape(parse(s)) for s in g["strokes"]]
    axes=[LineString(m)for m in g["medians"]]
    seen=set()
    for i,j,name,part,ac,bc in edits(before,axes,names):
        a,b=before[i],before[j]
        aa,bb=single(ac),single(bc)
        if aa is None or bb is None:
            continue
        if a.symmetric_difference(aa).area+b.symmetric_difference(bb).area<.04:
            continue
        union=a.union(b)
        if aa.union(bb).symmetric_difference(union).area>.01:
            continue
        mm=list(g["medians"])
        ss=list(g["strokes"])
        good=True
        for k,obj in ((i,aa),(j,bb)):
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
        if key in seen:continue
        if unary_union([shape(parse(ss[k])) for k in (i,j)]).symmetric_difference(union).area>.01:
            continue
        seen.add(key)
        yield [dict(owner=i+1,neighbor=j+1,kind=name,
                area=part.area,center=list(part.centroid.coords[0]),
                extent=max(165,1.72*scope(part)))],dict(g,strokes=ss,medians=mm)
