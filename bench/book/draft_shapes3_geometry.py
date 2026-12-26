"""Optional edits at touching terminals, independent of any verdict or key.

Every pair of intersecting strokes is examined. The caller may attach a
review panel to an alternative but may not pass an expected diagnosis.
"""
from dataclasses import dataclass
from shapely.geometry import LineString, Polygon, Point
from shapely.ops import unary_union
from draft_ownership_geometry import bands, single, shape, parse, outline, corrected_line, PX
from draft_shapes2_geometry import fragments,covered_bends,dist
from draft_shapes2_detail import polygons


@dataclass
class Change:
    owner:int
    neighbor:int
    name:str
    chip:Polygon
    mode:str


def scope(a):
    x,y,X,Y=a.bounds
    return max(X-x,Y-y)


def extra_terminal(i,j,a,b,axes):
    """End of one stroke is embedded in the other. Retain both alternatives."""
    other=a.intersection(b)
    if not .14*PX**2<other.area<.24*a.area:
        return
    for cap in polygons(other):
        if not .14*PX**2<cap.area or scope(cap)>12*PX:
            continue
        nearest=min(Point(axes[i].coords[s]).distance(cap) for s in (0,-1))
        if nearest>7*PX or axes[i].intersection(cap).length>.28*axes[i].length:
            continue
        # Removal is limited to material demonstrably already in the
        # other stroke and must leave a contiguous, complete main shaft.
        after=single(a.difference(cap))
        if after is None:
            continue
        yield Change(i,j,"端部搭接退至邻笔外缘",cap,"retreat")


def boundary(a,h,sign,near,axis):
    base=LineString([(h,-512),(h,1536)]) if axis else LineString([(-512,h),(1536,h)])
    line=a.intersection(base)
    if line.is_empty:
        return
    options=[child for child in getattr(line,"geoms",[line])
             if child.geom_type=="LineString" and child.length>1.0*PX]
    if not options:
        return
    field=int(axis)+(2 if sign==1 else 0)
    p=min(options,key=lambda v:abs(v.bounds[field]-near))
    if abs(p.bounds[field]-near)>7.5*PX:
        return
    return p.bounds[field]


def strip(i,j,a,b,axes,vertical=False):
    """Interpolate one flank between the two exposed sides of an adjacent bar."""
    side=int(vertical)
    def xy(t,n):
        return (n,t) if vertical else (t,n)
    for band in bands(b,vertical):
        if band.width<1.0*PX or band.width>8.2*PX or band.hi-band.lo<3.7*PX:
            continue
        for sign in (-1,1):
            anchor=band.lo if sign>0 else band.hi
            u,v=band.low-.03,band.high+.03
            if (a.bounds[1-side]+.28*PX>=u or a.bounds[3-side]-.28*PX<=v):
                continue
            x0=boundary(a,u,sign,anchor,side)
            x1=boundary(a,v,sign,anchor,side)
            if x0 is None or x1 is None or abs(x0-x1)>.7*(v-u):
                continue
            if sign*(anchor-.5*(x0+x1))< -3*PX:
                continue
            end=sign*225+anchor
            cut=Polygon([xy(x0,u),xy(x1,v),xy(end,v),xy(end,u)])
            for chip in polygons(a.intersection(cut)):
                lo,hi=chip.bounds[side],chip.bounds[side+2]
                outward=(hi-max(x0,x1) if sign>0 else min(x0,x1)-lo)
                if not .33*PX<outward<7.0*PX or not .17*PX**2<chip.area<.165*a.area:
                    continue
                if chip.bounds[3-side]-chip.bounds[1-side]<.4*(v-u):
                    continue
                if min(abs(lo-anchor),abs(hi-anchor))>5.8*PX:
                    continue
                if chip.distance(b)>.03:
                    continue
                if chip.intersection(b).area<.015*chip.area:
                    contact=chip.boundary.intersection(b.buffer(.12)).length
                    if contact<.45*band.width:
                        continue
                yield Change(i,j,"顺邻笔两侧外露边恢复主干",chip,"strip")


def accidental_slot(i,j,a,b):
    for it in (fragments,covered_bends):
        for method,patch,ev in it(a):
            if method!="restore" or patch.difference(b).area>.002:
                continue
            yield Change(i,j,"续接交叉处内缺",patch,"restore")


def mended_line(raw,poly,part):
    """Straighten a short local dogleg within a recovered side wall."""
    line=LineString(raw)
    if len(raw)>2:
        center=line.project(part.centroid)
        length=scope(part)
        d=min(5.9*PX,1.2*length+1.8*PX)
        l,r=max(0,center-d),min(line.length,center+d)
        span=r-l
        if span>3.5*PX:
            p,q=line.interpolate(l),line.interpolate(r)
            chord=LineString([p,q])
            if (chord.length>.81*span and span-chord.length>.24*PX
                and chord.difference(poly).length<.005):
                arclengths=[0.]
                for u,v in zip(raw,raw[1:]):
                    arclengths.append(arclengths[-1]+dist(u,v))
                selected=[Point(v).distance(chord) for v,z in zip(raw,arclengths)if l<z<r]
                if selected and max(selected)<2.1*PX:
                    changed=[v for v,z in zip(raw,arclengths)if z<l-.01]
                    changed.extend([list(p.coords[0]),list(q.coords[0])])
                    changed.extend(v for v,z in zip(raw,arclengths)if z>r+.01)
                    if LineString(changed).difference(poly).length<.005:
                        return changed
    return corrected_line(raw,poly)


def contacts(paths,axes):
    for i,a in enumerate(paths):
        if a.geom_type!="Polygon":
            continue
        for j,b in enumerate(paths):
            if i==j or b.geom_type!="Polygon" or a.distance(b)>.03:
                continue
            yield from accidental_slot(i,j,a,b)
            yield from strip(i,j,a,b,axes)
            yield from strip(i,j,a,b,axes,True)
            yield from extra_terminal(i,j,a,b,axes)



def buried_fragments(i,j,a,b,axes):
    """Keep the main body if clipping leaves loose tips on the far side."""
    if not a.intersects(b):
        return
    slots=sorted(polygons(a.difference(b)),key=lambda p:-p.area)
    if len(slots)<=1 or slots[0].area<.81*a.area:
        return
    add=single(a.difference(slots[0]))
    if add is None or scope(add)>10.5*PX or add.area<.15*PX**2:
        return
    if add.difference(b).area>.55*add.area:
        return
    yield Change(i,j,"分离交界后遗留的细角",add,"split")


def cutback(i,j,a,b,axes):
    """Use the established flank of a real angular shoulder as the seam."""
    x,y,X,Y=a.bounds
    seq=list(a.exterior.simplify(.05).coords)
    for p,q in zip(seq,seq[1:]):
        width=abs(p[0]-q[0])
        if not 1.45*PX<width or abs(p[1]-q[1])>1.2*width:
            continue
        if min(p[1],q[1])<Y-9.5*PX and max(p[1],q[1])>y+9.5*PX:
            continue
        def line(x0):
            return p[1]+(q[1]-p[1])*(x0-p[0])/(q[0]-p[0])
        for sign in (1,-1):
            def u(x):
                return line(x)+sign*230
            blade=Polygon([(x-1,line(x-1)),(X+1,line(X+1)),(X+1,u(X+1)),(x-1,u(x-1))])
            for chip in polygons(a.intersection(blade)):
                if chip.distance(b)>.02 or chip.area>.23*a.area or chip.area<.17*PX**2:
                    continue
                if scope(chip)>8.7*PX:
                    continue
                if min(chip.distance(Point(s)) for s in (p,q))>.065:
                    continue
                if chip.intersection(b).area<.42*chip.area:
                    if chip.boundary.intersection(b.buffer(.15)).length<.28*chip.length:
                        continue
                if min(Point(axes[i].coords[n]).distance(chip) for n in (0,-1))>6.8*PX:
                    continue
                yield Change(i,j,"沿外露斜肩切去附尖",chip,"cutback")


def enclosing_stem(i,j,a,b,axes):
    """Rectangular continuation of a neighboring shaft into a side dot."""
    if scope(a)>25*PX or a.area>.84*b.area:
        return
    for band in bands(b,True):
        if band.hi-band.lo<6*PX or not 2.2*PX<band.width<9.8*PX:
            continue
        if not -3*PX<band.hi-a.bounds[3]<7*PX:
            continue
        if not -.9*PX<a.bounds[0]-band.low<.9*PX:
            continue
        x0,y0,x1,y1=a.bounds
        v=band.high
        if x1-v<1.8*PX:
            continue
        clip=Polygon([(x0-1,y0-1),(v,y0-1),(v,y1+1),(x0-1,y1+1)])
        chip=single(a.intersection(clip))
        if chip is None or chip.distance(b)>.02:
            continue
        if not .4*PX**2<chip.area<.46*a.area:
            continue
        if chip.boundary.intersection(b.buffer(.15)).length<.27*chip.length:
            continue
        yield Change(i,j,"恢复竖身上端由侧点带走的部分",chip,"extend")


def added_contacts(paths,axes):
    for i,a in enumerate(paths):
        if a.geom_type!="Polygon":
            continue
        for j,b in enumerate(paths):
            if i==j or b.geom_type!="Polygon" or a.distance(b)>.03:
                continue
            yield from buried_fragments(i,j,a,b,axes)
            yield from cutback(i,j,a,b,axes)
            yield from enclosing_stem(i,j,a,b,axes)


def generate(g,*,secondary=False):
    paths=[shape(parse(s)) for s in g["strokes"]]
    axes=[LineString(m) for m in g["medians"]]
    seen=set()
    for event in (added_contacts if secondary else contacts)(paths,axes):
        i,j=event.owner,event.neighbor
        a,b=paths[i],paths[j]
        chip=event.chip
        if event.mode=="restore":
            aa=single(a.union(chip))
            bb=b
        elif event.mode=="retreat":
            aa=single(a.difference(chip))
            bb=b
        else:
            aa=single(a.difference(chip))
            bb=single(b.union(chip))
        if aa is None or bb is None:
            continue
        prior=a.union(b)
        if prior.symmetric_difference(aa.union(bb)).area>.01:
            continue
        if aa.symmetric_difference(a).area<.01:
            continue
        m=mended_line(g["medians"][i],aa,chip)
        if not m or LineString(m).length<.71*axes[i].length or not LineString(m).is_simple:
            continue
        if LineString(m).difference(aa).length>.01 or axes[j].difference(bb).length>.01:
            continue
        ss=list(g["strokes"])
        mm=list(g["medians"])
        ss[i],mm[i]=outline(aa),m
        if bb.symmetric_difference(b).area>.005:
            ss[j]=outline(bb)
        signature=(i,j,ss[i],ss[j])
        if signature in seen:
            continue
        if prior.symmetric_difference(unary_union([shape(parse(ss[k])) for k in (i,j)])).area>.01:
            continue
        seen.add(signature)
        yield event,dict(g,strokes=ss,medians=mm)
