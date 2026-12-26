"""Local alternatives for abutting nib corners and multi-pen shaft notches."""
from itertools import combinations
from shapely import get_coordinates
from shapely.geometry import box,Polygon,Point,LineString
from shapely.ops import unary_union,substring
from draft_ownership_geometry import single, shape, parse, outline, corrected_line, PX
from draft_shapes2_detail import polygons,edges
from draft_shapes3_geometry import scope,mended_line
from draft_shapes2_geometry import dist,unit,dot,project
from draft_shapes4_exchange import flank_patches,side_seam
from draft_shapes4_extra import contiguous


def perimeter_chords(a,b,allow_shared=False):
    """All short chords whose endpoints are on the original outer contour."""
    region=single(a.union(b))
    if region is None:return
    outer=LineString(region.exterior.coords)
    pset=get_coordinates(a.boundary.intersection(b.boundary))
    lengths=set(outer.project(Point(p)) for p in pset if Point(p).distance(outer)<.01)
    if not 2<=len(lengths)<=9:return
    for l,h in combinations(sorted(lengths),2):
        if not .03*PX<outer.interpolate(l).distance(outer.interpolate(h))<10.5*PX:
            continue
        if min(h-l,outer.length-(h-l))<5.5*PX:continue
        side=list(substring(outer,l,h).coords)
        tail=list(substring(outer,h,outer.length).coords)
        lead=list(substring(outer,0,l).coords)
        if min(len(side),len(tail)+len(lead)-1)<3:continue
        u,v=Polygon(side),Polygon(tail+lead[1:])
        if not u.is_valid or not v.is_valid:continue
        if u.intersection(a).area<v.intersection(a).area:u,v=v,u
        first=a.symmetric_difference(u)
        second=b.symmetric_difference(v)
        if first.area>.37*a.area or second.area>.37*b.area:continue
        chip=unary_union(list(polygons(first))+list(polygons(second)))
        if not .009*PX**2<chip.area<21*PX**2 or scope(chip)>11*PX:continue
        if (chip.difference(a.intersection(b)).area<.009*PX**2)!=allow_shared:continue
        if u.union(v).symmetric_difference(region).area>.008:continue
        yield chip,u,v


def fine_hair(a):
    """A subpixel base on a continuous shaft with a long thin transverse spur."""
    vv=list(a.exterior.simplify(.015).coords)[:-1]
    n=len(vv)
    for i,p in enumerate(vv):
        start=vv[i-1]
        if dist(start,p)<1.45*PX:continue
        before=unit(start,p)
        for j in range(i+2,min(i+10,i+n-2)):
            q=vv[j%n]
            end=vv[(j+1)%n]
            if dist(q,end)<1.45*PX or not .002*PX<dist(p,q)<1.6*PX:continue
            if dot(before,unit(q,end))<.979:continue
            if abs(project(q,p,before)[1])>.19*PX:continue
            seq=[vv[m%n]for m in range(i,j+1)]
            if max(abs(project(x,p,before)[1])for x in seq[1:-1])<.6*PX:continue
            chip=Polygon(seq)
            if not chip.is_valid or not .004*PX**2<chip.area<.07*a.area:continue
            if chip.difference(a).area<.002:yield "tab",chip


def supports(i,ink,forms):
    return {j:p for j,p in enumerate(forms) if i!=j and ink.intersection(p).area>.002}


def fill(i,a,forms,axes,names):
    for mode,chip in flank_patches(a):
        if mode!="notch":continue
        sources=supports(i,chip,forms)
        if not sources or len(sources)>4:continue
        wet=unary_union(list(sources.values()))
        stroke=chip.intersection(wet)
        if stroke.area<.90*chip.area:continue
        aa=a.union(stroke)
        anchor=max(sources,key=lambda k:chip.intersection(sources[k]).area)
        yield i,anchor,"按相邻边共同补回缺口",chip,{i:aa,**sources}
        if names[i] not in ("竖","竖弯钩","横","竖钩"):continue
        for j,b in sources.items():
            if names[j] not in ("撇","平撇","点","捺"):continue
            yield i,j,"补横竖主干并还原斜笔首",chip,{i:aa,**sources,j:b.difference(stroke)}


def crop(i,a,forms,axes,names):
    for mode,chip in list(fine_hair(a))+list(flank_patches(a)):
        if mode!="tab" or chip.intersection(axes[i]).length>.06*PX:continue
        aa=a.difference(chip)
        for j,b in enumerate(forms):
            if i==j or chip.distance(b)>.04:continue
            if chip.boundary.intersection(b.buffer(.24,quad_segs=2)).length<.09*chip.length:continue
            yield i,j,"顺两段笔缘清除伸出的窄丝",chip,{i:aa,j:b.union(chip)}
        if len(supports(i,chip,forms))>1:
            src=supports(i,chip,forms)
            others=unary_union(list(src.values()))
            if others.covers(chip):
                j=max(src,key=lambda k:chip.intersection(src[k]).area)
                yield i,j,"还原交口自有斜边",chip,{i:aa,**src}
        yield from side_seam(i,a,chip,a,forms,axes,names)


def proposals(names,paths,axes):
    for i,a in enumerate(paths):
        if a.geom_type!="Polygon":continue
        yield from fill(i,a,paths,axes,names)
        yield from crop(i,a,paths,axes,names)
        for j,b in enumerate(paths):
            if j>=i or b.geom_type!="Polygon" or not a.intersects(b):continue
            for chip,p,q in perimeter_chords(a,b):
                yield i,j,"沿原字两端露边分清交口",chip,{i:p,j:q}


def generate(g,names):
    from draft_shapes4_exchange import produce
    yield from produce(g,names,proposals)
