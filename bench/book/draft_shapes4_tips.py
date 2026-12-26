"""Examine paired tips and duplicated material, retaining alternatives locally."""
from shapely.geometry import Polygon,Point,box
from shapely.ops import unary_union
from draft_ownership_geometry import single,PX
from draft_shapes2_detail import polygons,edges
from draft_shapes2_geometry import dist,unit,dot
from draft_shapes3_geometry import scope
from draft_shapes4_extra import contiguous
from draft_shapes4_exchange import produce,band_at,flank_patches
from draft_shapes4_restore import perimeter_chords,fill


def tips(a):
    """Local short tooth on a convex corner without support on the opposite side."""
    line=list(a.exterior.simplify(.06).coords)[:-1]
    n=len(line)
    for k,p in enumerate(line):
        q,r=line[k-1],line[(k+1)%n]
        length=dist(p,q)
        width=dist(p,r)
        if min(length,width)<.33*PX or max(length,width)>7.4*PX:continue
        if dot(unit(p,q),unit(p,r))<.38:continue
        if dist(q,r)>.93*max(length,width):continue
        chip=Polygon([q,p,r])
        if not chip.is_valid or not .015*PX**2<chip.area<.122*a.area:continue
        if chip.difference(a).area<.01:yield chip


def upright(i,a,axis,names,paths):
    if names[i]!="竖":return
    sides=band_at(a,.5*(axis.bounds[0]+axis.bounds[2]))
    if not sides:return
    lo,hi=sides
    rod=box(lo,-245,hi,1400)
    for chip in polygons(a.difference(rod)):
        if chip.area>.15*a.area or chip.area<.10*PX**2 or scope(chip)>24.5*PX:continue
        if chip.intersection(axis).length>.05*PX or chip.bounds[3]>a.bounds[3]-.25*PX:continue
        for j,b in enumerate(paths):
            if j==i or names[j] not in ("撇","平撇","捺","点"):continue
            if not contiguous(chip,b):continue
            aa=a.difference(chip)
            bb=b.union(chip)
            yield i,j,"沿竖缘接回斜笔首",chip,{i:aa,j:bb}
            yield i,j,"按竖的直段分清斜笔",chip,{i:aa,j:bb.difference(rod)}


def triad(i,a,names,paths):
    if names[i] in ("横","竖","点"):return
    for mode,chip in flank_patches(a):
        if mode!="tab":continue
        for j,b in enumerate(paths):
            if names[j]!="竖" or not contiguous(chip,b):continue
            for x,p,q in edges(b,True):
                if not chip.bounds[0]<x<chip.bounds[2] or q<chip.bounds[1] or p>chip.bounds[3]:continue
                low=chip.intersection(box(-245,-245,x,1400))
                high=chip.difference(low)
                if not contiguous(high,b):continue
                for k,c in enumerate(paths):
                    if names[k] not in ("撇","平撇") or not contiguous(low,c):continue
                    pairs={i:a.difference(chip),j:b.union(high),k:c.union(low)}
                    yield i,j,"把细角沿竖左缘归还两笔",chip,pairs


def combine_gaps(i,a,paths,axes,names):
    if names[i] not in ("撇","平撇","平捺","竖","竖钩"):return
    coverage=[t for t in fill(i,a,paths,axes,names) if "共同" in t[2]]
    if len(coverage)<2:return
    area=unary_union([t[3] for t in coverage])
    if scope(area)>20.*PX or area.area>.16*a.area:return
    changed={k:paths[k]for t in coverage for k in t[4]}
    changed[i]=unary_union([t[4][i] for t in coverage])
    yield i,coverage[0][1],"接回交口两侧连续缺边",area,changed


def choices(names,paths,axes):
    for i,a in enumerate(paths):
        if a.geom_type!="Polygon":continue
        yield from upright(i,a,axes[i],names,paths)
        yield from triad(i,a,names,paths)
        yield from combine_gaps(i,a,paths,axes,names)
        spikes=list(tips(a))
        for j,b in enumerate(paths):
            if i==j or b.geom_type!="Polygon" or a.distance(b)>.03:continue
            if i>j:
                for chip,p,q in perimeter_chords(a,b,allow_shared=True):
                    yield i,j,"沿邻接墨边分开两笔重复的端部",chip,{i:p,j:q}
            for chip in spikes:
                if not contiguous(chip,b) or chip.intersection(axes[i]).length>.05*PX:continue
                yield i,j,"将附带细尖归还本笔边缘",chip,{i:a.difference(chip),j:b.union(chip)}


def generate(g,names):
    yield from produce(g,names,choices)
