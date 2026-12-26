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
    if X-x>13*PX or Y-y>17*PX or not .25*PX<h-y<6.2*PX:
        return
    if Y-h<2.2*PX or X<b.bounds[2]-8.5*PX:
        return
    if axes[i].coords[-1][1]>h+2.5*PX or a.distance(b)>.02:
        return
    # The two strokes touch beside the serif. Detach along the narrowest
    # section above the roof for which the entire cap stays connected.
    choices=[]
    for k in range(39):
        cut=h+PX*(k-6)/10
        if cut<y+.9*PX or cut>Y-2.15*PX:
            continue
        cross=a.intersection(LineString([(x-1,cut),(X+1,cut)]))
        if not .2<cross.length<4.6*PX:
            continue
        chip=single(a.intersection(box(x-1,y-1,X+1,cut)))
        if chip is None or not .065*a.area<chip.area<.65*a.area:
            continue
        if not transfer_possible(a,b,chip):
            continue
        choices.append((cross.length+.12*abs(cut-h),chip))
    if choices:
        chip=min(choices,key=lambda p:p[0])[1]
        yield correction("点尾误带折角",i,j,chip)


def double_corner(i,j,a,b,axes,vertical):
    if a.distance(b)>.03 or b.bounds[2]<a.bounds[2]-2*PX:
        return
    x,y,X,Y=a.bounds
    h=roof(b)
    if h is None or h<y-3.5*PX or h>Y+.1:
        return
    for cut,lo,hi in sorted(edges(a,True),key=lambda u:u[2]-u[1],reverse=True):
        if not .8*PX<X-cut<8.9*PX or a.contains(Point(cut+.1,(lo+hi)/2)):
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
            if abs(L-cut)>.1 or R-cut<1.05*PX or T-B>8.1*PX or T>=top-.1:
                continue
            if B>h+.85*PX or T<h-.95*PX or chip.area>.275*a.area:
                continue
            if vertical and T>Y-.14*PX:
                continue
            if not transfer_possible(a,b,chip):
                continue
            yield correction("竖边带走折笔" if vertical else "折底误带下折肩",i,j,chip)
            return


def oblique_tabs(i,a,paths,axes,labels):
    """Continue a sloped edge through an attached side lobe or an inward slot."""
    seq=list(a.exterior.simplify(.035).coords)[:-1]
    n=len(seq)
    for direction in (1,-1):
        pts=seq[::direction]
        for idx,p in enumerate(pts):
            prev=pts[idx-1]
            if dist(prev,p)<3.5*PX:
                continue
            t=unit(prev,p)
            if abs(t[1])>.48:
                continue
            chain=[p]
            for steps in range(1,min(n-2,10)):
                q=pts[(idx+steps)%n]
                u,v=project(q,p,t)
                if abs(u)>11*PX or u< -2*PX or abs(v)>8.5*PX:
                    break
                if len(chain)==1:
                    if abs(v)<.16*PX:
                        break
                    chain.append(q)
                    continue
                prior=chain[-1]
                up,vp=project(prior,p,t)
                if v*vp>0 and abs(v)>.02:
                    chain.append(q)
                    continue
                if abs(v-vp)<.01:
                    break
                if abs(v)<.02:
                    end=q
                else:
                    z=vp/(vp-v)
                    end=tuple(x+z*(y-x) for x,y in zip(prior,q))
                width=dist(p,end)
                if not .12*PX<width<8.2*PX:
                    break
                size=max(abs(project(vv,p,t)[1]) for vv in chain[1:])
                if not .34*PX<size<7.6*PX:
                    break
                chip=Polygon(chain+[end])
                if not chip.is_valid or not .25*PX**2<chip.area<.117*a.area:
                    break
                overlap=chip.intersection(a).area
                for j,b in enumerate(paths):
                    if i==j or b.geom_type!="Polygon" or chip.distance(b)>.02:
                        continue
                    if overlap<.002 and chip.difference(b).area<.002:
                        yield correction("斜向续接切口",i,j,chip,"restore")
                        break
                    if abs(chip.area-overlap)>.002 or chip.intersection(axes[i]).length>.08*PX:
                        continue
                    if chip.difference(b).area>.002:
                        if size>4.6*PX or width>4.9*PX or axes[j].distance(chip)>2.5*PX:
                            continue
                    if transfer_possible(a,b,chip):
                        yield correction("斜向续接突角",i,j,chip)
                        break
                break


def covered_slot(i,a,paths,axes):
    """Preserve the outer bend and restore a small notch over another stroke."""
    pts=list(a.exterior.simplify(.09).coords)[:-1]
    n=len(pts)
    for start,p in enumerate(pts):
        for count in range(2,min(n-2,8)):
            jx=start+count
            q=pts[jx%n]
            d=dist(p,q)
            if not .85*PX<d<7.8*PX:
                continue
            u=unit(p,q)
            pre=unit(pts[start-1],p)
            post=unit(q,pts[(jx+1)%n])
            if min(dot(pre,u),dot(post,u))<.85 or max(dot(pre,u),dot(post,u))<.964:
                continue
            chain=[pts[nx%n] for nx in range(start,jx+1)]
            height=max(abs(project(t,p,u)[1]) for t in chain[1:-1])
            if height<.66*PX or height>2*max(d,PX):
                continue
            chip=Polygon(chain)
            if not chip.is_valid or not .52*PX**2<chip.area<.135*a.area:
                continue
            if chip.intersection(a).area>.005:
                continue
            for j,b in enumerate(paths):
                if i!=j and chip.difference(b).area<.002:
                    yield correction("弯笔内缘回补",i,j,chip,"restore")
                    break


def candidates(paths,mm,names):
    axes=[LineString(m) for m in mm]
    for i,a in enumerate(paths):
        if a.geom_type!="Polygon":
            continue
        yield from oblique_tabs(i,a,paths,axes,names)
        if names[i] in ("竖","竖钩","竖提","撇","捺","横折","横折钩"):
            yield from covered_slot(i,a,paths,axes)
        for j,b in enumerate(paths):
            if i==j or b.geom_type!="Polygon" or names[j] not in ("横折","横折钩"):
                continue
            if names[i] in ("点","平点"):
                yield from split_point(i,j,a,b,axes)
            if names[i] in ("横折","竖"):
                yield from double_corner(i,j,a,b,axes,names[i]=="竖")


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
