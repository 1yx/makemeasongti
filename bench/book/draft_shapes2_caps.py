"""Find attached end caps and oblique seams from isolated stroke geometry."""
from shapely.geometry import Polygon, LineString, box, Point
from shapely.ops import unary_union
from draft_shapes2_geometry import parse, shape, PX, dot, dist, unit, project
from draft_shapes2_detail import polygons, correction, edges, single, corrected_line, outline


def transfer_possible(a,b,piece):
    return (piece.distance(b)<.02 and piece.area>.18*PX**2 and
            piece.boundary.intersection(b.buffer(.13,quad_segs=2)).length>
            max(.7*PX,.14*piece.length) and single(b.union(piece)) is not None and
            single(a.difference(piece)) is not None)


def roof(a):
    """Seek the upper side of the long horizontal stroke approaching a fold."""
    x,y,X,Y=a.bounds
    options=[]
    for h,lo,hi in edges(a,False):
        if h<Y-6*PX or hi-lo<3.7*PX:
            continue
        mid=(lo+hi)/2
        if not a.contains(Point(mid,h-.2)) or a.contains(Point(mid,h+.2)):
            continue
        options.append((hi-lo,h))
    if options:
        return max(options)[1]


def split_point(i,j,a,b,axes):
    h=roof(b)
    if h is None:
        return
    x,y,X,Y=a.bounds
    if X-x>15*PX or Y-y>18*PX or not .25*PX<h-y<6.2*PX:
        return
    if Y-h<2.2*PX or X<b.bounds[2]-8.5*PX:
        return
    if axes[i].coords[-1][1]>h+2.5*PX or a.distance(b)>.02:
        return
    # Find two re-entrant exterior corners where the rounded bottom
    # of the point touches both sides of a fold's triangular cap.
    union=single(a.union(b))
    if union is None:
        return
    outline_ring=union.exterior
    pts=list(outline_ring.simplify(.25).coords)[:-1]
    reflex=[]
    for z,p in enumerate(pts):
        if not x-.2*PX<p[0]<X+.25*PX or not h+.2*PX<p[1]<h+6.4*PX:
            continue
        prev,nxt=pts[z-1],pts[(z+1)%len(pts)]
        u=unit(prev,p)
        v=unit(p,nxt)
        cross=u[0]*v[1]-u[1]*v[0]
        if cross*(1 if outline_ring.is_ccw else -1)<-.24:
            reflex.append(p)
    choices=[]
    for left in reflex:
        for right in reflex:
            if not 1.1*PX<right[0]-left[0]<6.8*PX:
                continue
            slope=(right[1]-left[1])/(right[0]-left[0])
            if abs(slope)>1.28:
                continue
            bottom=min(y,b.bounds[1])-10*PX
            line=lambda x:left[1]+(x-left[0])*slope
            x0,x1=x-1,X+1
            region=Polygon([(x0,bottom),(x0,line(x0)),(x1,line(x1)),(x1,bottom)])
            chip=single(a.intersection(region))
            if chip is None or not .065*a.area<chip.area<.63*a.area:
                continue
            if not transfer_possible(a,b,chip):
                continue
            seam=LineString([left,right])
            if seam.difference(union).length>.05:
                continue
            new_tip=single(a.difference(chip))
            if new_tip.boundary.intersection(region.buffer(.15)).length>seam.length+2.0:
                continue
            choices.append((seam.length,chip))
    if choices:
        chip=min(choices,key=lambda p:p[0])[1]
        yield correction("点尾误带折角",i,j,chip)
        return
    # The two strokes touch beside the serif. Detach along the narrowest
    # section above the roof for which the entire cap stays connected.
    choices=[]
    for k in range(63):
        cut=h+PX*(k-6)/10
        if cut<h+1.65*PX or cut>min(Y-2.15*PX,b.bounds[3]+.17*PX):
            continue
        cross=a.intersection(LineString([(x-1,cut),(X+1,cut)]))
        if not .2<cross.length<7.35*PX or cross.geom_type!="LineString":
            continue
        chip=single(a.intersection(box(x-1,y-1,X+1,cut)))
        if chip is None or not .065*a.area<chip.area<.65*a.area:
            continue
        if not transfer_possible(a,b,chip):
            continue
        choices.append((cross.length+.07*abs(cut-b.bounds[3]),chip))
    if choices:
        chip=min(choices,key=lambda p:p[0])[1]
        yield correction("点尾误带折角",i,j,chip)


def double_corner(i,j,a,b,axes,vertical):
    if a.distance(b)>.03 or b.bounds[2]<a.bounds[2]-6.2*PX:
        return
    x,y,X,Y=a.bounds
    h=roof(b)
    if h is None or h<y-3.5*PX or h>Y+.1:
        return
    for cut,lo,hi in sorted(edges(a,True),key=lambda u:u[2]-u[1],reverse=True):
        if not .8*PX<X-cut<15.5*PX or a.contains(Point(cut+.1,(lo+hi)/2)):
            continue
        if vertical:
            if h<hi-2.2*PX or abs(b.bounds[0]-cut)>2.0*PX:
                continue
            top=Y+1
        else:
            if lo<h-5*PX or lo>h+2*PX or hi-lo<2.6*PX:
                continue
            top=(lo+hi)/2
        for chip in polygons(a.intersection(box(cut,y-1,X+1,top))):
            L,B,R,T=chip.bounds
            if abs(L-cut)>.1 or R-cut<1.05*PX or T-B>12.7*PX or T>=top-.1:
                continue
            if B>h+.85*PX or T<h-.95*PX or chip.area>.36*a.area:
                continue
            if vertical and T>Y-.14*PX:
                continue
            if not transfer_possible(a,b,chip):
                continue
            yield correction("竖边带走折笔" if vertical else "折底误带下折肩",i,j,chip)
            return



def candidates(paths,mm,names):
    axes=[LineString(m) for m in mm]
    for i,a in enumerate(paths):
        if a.geom_type!="Polygon" or names[i] not in ("点","横折"):
            continue
        for j,b in enumerate(paths):
            if i==j or b.geom_type!="Polygon" or names[j] not in ("横折","横折钩"):
                continue
            if names[i]=="点":
                yield from split_point(i,j,a,b,axes)
            else:
                yield from double_corner(i,j,a,b,axes,False)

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
        updated=corrected_line(mm[i],z,downward=event.kind=="折底误带下折肩")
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
