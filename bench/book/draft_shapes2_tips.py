"""Extra alternatives for asymmetric shoulder contacts in congested strokes."""
from shapely.geometry import Polygon, LineString, box, Point
from shapely.ops import unary_union
from draft_shapes2_geometry import parse, shape, PX, dot, dist, unit, project
from draft_shapes2_detail import polygons, correction, single, corrected_line, outline
from draft_shapes2_seams import transfer_possible, covered_slot
from draft_junctions import bands


def shoulder(i,j,a,b,axes):
    """A downward dot took the triangular top of a vertical stem."""
    if a.distance(b)>.03 or b.bounds[2]<=a.bounds[2]+2*PX:
        return
    for band in bands(a,True):
        l,r=band.low,band.high
        if band.hi<a.bounds[3]-3.1*PX or abs(b.bounds[0]-l)>1.2*PX:
            continue
        if not 1.8*PX<band.width<8.5*PX or band.hi-band.lo<5.5*PX:
            continue
        if b.bounds[3]<band.hi-.2*PX or b.bounds[3]>band.hi+7.1*PX:
            continue
        for chip in polygons(b.intersection(box(l,band.hi-4*PX,r,b.bounds[3]+1))):
            if not .75*PX**2<chip.area<.43*b.area or chip.bounds[1]<band.hi-3.6*PX:
                continue
            if chip.bounds[2]-chip.bounds[0]<.41*band.width:
                continue
            if axes[i].intersection(chip).length>.08*PX or not transfer_possible(b,a,chip):
                continue
            yield correction("旁点误带竖头",j,i,chip)
            return


def surface(i,a,paths,axes,names):
    """Follow sloping edges through acute terminal contacts."""
    pts=list(a.exterior.simplify(.035).coords)[:-1]
    for direction in (1,-1):
        vv=pts[::direction]
        for k,p in enumerate(vv):
            base=vv[k-1]
            if dist(base,p)<2.1*PX:
                continue
            t=unit(base,p)
            chain=[p]
            for off in range(1,min(len(vv)-2,15)):
                q=vv[(k+off)%len(vv)]
                u,v=project(q,p,t)
                if abs(v)>7.2*PX or u>17*PX or u< -3*PX:
                    break
                if len(chain)==1:
                    if abs(v)<.14*PX:
                        break
                    chain.append(q)
                    continue
                zu,zv=project(chain[-1],p,t)
                if zv*v>0 and abs(v)>.01:
                    chain.append(q)
                    continue
                if abs(zv-v)<.002:
                    break
                ratio=zv/(zv-v)
                end=tuple(g+(h-g)*ratio for g,h in zip(chain[-1],q))
                gap=Polygon(chain+[end])
                if not gap.is_valid or not .155*PX**2<gap.area<.16*a.area:
                    break
                if not .12*PX<dist(p,end)<13.6*PX:
                    break
                clip=gap.intersection(a).area
                if clip>.001 and abs(clip-gap.area)>.001:
                    break
                depth=max(abs(project(v,p,t)[1])for v in chain)
                if depth<.68*PX:
                    break
                for j,b in enumerate(paths):
                    if i==j or b.geom_type!="Polygon" or gap.distance(b)>.03:
                        continue
                    if clip<.002:
                        if gap.difference(b).area>.001:
                            continue
                        yield correction("顺交会延续笔身",i,j,gap,"restore")
                        continue
                    if not transfer_possible(a,b,gap):
                        continue
                    if min(axes[j].distance(gap),axes[i].distance(gap))>4.1*PX:
                        continue
                    if gap.intersection(axes[i]).length>PX*.25:
                        continue
                    yield correction("顺笔缘归还细角",i,j,gap)
                break


def smooth(m,poly,part):
    if len(m)<4:
        return m
    line=LineString(m)
    center=line.project(part.centroid)
    left=max(0,center-7.75*PX)
    right=min(line.length,center+7.75*PX)
    if right-left<8*PX:
        return m
    a,b=line.interpolate(left),line.interpolate(right)
    direct=LineString([a,b])
    if direct.difference(poly.buffer(-.45*PX)).length>1:
        return m
    if direct.length>.98*(right-left):
        return m
    offsets=[line.project(Point(p)) for p in m]
    middle=[p for p,t in zip(m,offsets)if left<t<right]
    if not middle or max(Point(p).distance(direct) for p in middle)>2.*PX:
        return m
    nodes=[p for p,t in zip(m,offsets)if t<left-.1]+[list(a.coords[0]),list(b.coords[0])]
    nodes.extend(p for p,t in zip(m,offsets)if t>right+.1)
    return nodes if LineString(nodes).is_simple else m


def candidates(paths,mm,names):
    axes=[LineString(m) for m in mm]
    for i,a in enumerate(paths):
        if a.geom_type!="Polygon":
            continue
        yield from surface(i,a,paths,axes,names)
        if names[i] in ("撇","捺","横折","横折钩"):
            yield from covered_slot(i,a,paths,axes)
        if names[i]=="竖":
            for j,b in enumerate(paths):
                if i!=j and names[j]=="点" and b.geom_type=="Polygon":
                    yield from shoulder(i,j,a,b,axes)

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
        mm[i]=smooth(updated,z,chip) if names[i] in ("撇","捺") else updated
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
