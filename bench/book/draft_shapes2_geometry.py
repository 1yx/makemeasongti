"""Local proposals using a pen edge observed on both sides of a contact.

All decisions use contours and centerlines of participating strokes. The task
list supplies documents only. No classifier, sample score, or final verification
feature is imported. Alternatives are quarantined for human review.
"""
from __future__ import annotations

from dataclasses import dataclass
import math

from shapely.geometry import Point, LineString, Polygon
from shapely.ops import unary_union

from draft_junctions import PX, parse, shape
from draft_ownership_geometry import single, outline


@dataclass
class Repair:
    kind: str
    owner: int
    neighbor: int
    part: Polygon
    evidence: dict
    priority: float


def dot(u,v):
    return u[0]*v[0] + u[1]*v[1]


def dist(a,b):
    return math.hypot(b[0]-a[0],b[1]-a[1])


def relative(p,o):
    return p[0]-o[0], p[1]-o[1]


def unit(p,q):
    d=dist(p,q)
    return (q[0]-p[0])/d,(q[1]-p[1])/d


def project(p,origin,tangent):
    v=relative(p,origin)
    return dot(v,tangent), v[1]*tangent[0]-v[0]*tangent[1]


def support(points,anchor,step,tangent):
    """Length of a straight run supported by actual exterior samples."""
    origin=points[anchor%len(points)]
    total=0.
    for i in range(1,10):
        p=points[(anchor+step*i)%len(points)]
        u,v=project(p,origin,tangent)
        if step*u<=total or abs(v)>min(2.3, .64+.041*abs(u)):
            break
        total=step*u
    return total


def fragments(path):
    if path.geom_type!="Polygon" or path.is_empty:
        return
    pts=list(path.exterior.simplify(.17).coords)[:-1]
    n=len(pts)
    for start in range(n):
        p=pts[start]
        for skip in range(2,min(n-2,10)):
            end=start+skip
            q=pts[end%n]
            length=dist(p,q)
            if not .37*PX < length < 32*PX:
                continue
            t=unit(p,q)
            # A continuation is inferred only when the contour supplies a
            # sufficiently long actual straight run on one or both sides.
            back=support(pts,start,-1,t)
            ahead=support(pts,end,1,t)
            paired=min(back,ahead)>1.15*PX and back+ahead>max(length,3.2*PX)
            single_ended=max(back,ahead)>max(3.7*PX,1.38*length)
            if not paired and not single_ended:
                continue
            chain=[pts[k%n] for k in range(start,end+1)]
            profile=[project(v,p,t) for v in chain[1:-1]]
            normal=[v for u,v in profile]
            if max(normal)*min(normal)<-.01:
                continue
            depth=max(map(abs,normal))
            if length>13.8*PX and (not paired or abs(t[1])<.995):
                continue
            if not .32*PX < depth < 6.5*PX or depth>(10 if paired else 1.92)*length:
                continue
            if min(u for u,v in profile)<-.06*length or max(u for u,v in profile)>1.06*length:
                continue
            chip=Polygon(chain)
            if not chip.is_valid or chip.area < .23*PX*PX or chip.area>.19*path.area:
                continue
            if not .25*depth*length < chip.area < .89*depth*length:
                continue
            # Concave gaps and outward burrs are treated asymmetrically.
            overlap=path.intersection(chip).area
            if overlap<.001:
                which="restore"
            elif chip.area-overlap<.001:
                which="transfer"
            else:
                continue
            yield which,chip,dict(paired=paired,support_before=back,support_after=ahead,
                depth=depth,length=length,boundary=[list(p),list(q)],alignment=max(map(abs,t)),axis="v" if abs(t[1])>abs(t[0]) else "h")


def raised_top_notch(a):
    """Continue a horizontal roof into the rising stroke of a serif.

    The plateau on the left must be established by the contour itself. The
    sloping edge on the right must cross the plateau from below, and the
    opposing shaft must independently cover *every* added point.
    """
    if a.geom_type != "Polygon":
        return
    samples=list(a.exterior.simplify(.08).coords)[:-1]
    n=len(samples)
    for direction in (-1,1):
        pts=samples[::direction]
        for index,p in enumerate(pts):
            previous=pts[index-1]
            if p[0]-previous[0]<1.6*PX or abs(p[1]-previous[1])>.24:
                continue
            y=p[1]
            chain=[p]
            for jump in range(1,min(9,n-1)):
                q=pts[(index+jump)%n]
                if q[0]<p[0]-.6*PX or q[1]<y-2.2*PX:
                    break
                if q[1]<y-.03:
                    chain.append(q)
                    continue
                if len(chain)==1:
                    break
                u=chain[-1]
                if q[1]-u[1]<.27*PX:
                    break
                fraction=(y-u[1])/(q[1]-u[1])
                end=(u[0]+fraction*(q[0]-u[0]),y)
                d=end[0]-p[0]
                if not .9*PX < d < 6.8*PX:
                    break
                gap=Polygon(chain+[end])
                depth=y-gap.bounds[1]
                if gap.is_valid and gap.area>.24*PX**2 and gap.intersection(a).area<.002:
                    yield "restore",gap,dict(paired=False,support_before=p[0]-previous[0],
                        support_after=0,depth=depth,length=d,boundary=[list(p),list(end)],
                        alignment=1.,axis="h",roof=True)
                break


def covered_bends(a):
    """Local smoothing at a pierced curved flank with matching tangents."""
    if a.geom_type!="Polygon":
        return
    pts=list(a.exterior.simplify(.65).coords)[:-1]
    n=len(pts)
    for i,p in enumerate(pts):
        for skip in (2,3,4):
            if skip>=n-2:
                break
            j=i+skip
            q=pts[j%n]
            length=dist(p,q)
            if not 1.3*PX < length < 6.0*PX:
                continue
            back,ahead=pts[i-1],pts[(j+1)%n]
            bv,av=dist(back,p),dist(q,ahead)
            if min(bv,av)<.53*PX or bv+av<.80*length:
                continue
            tangent=unit(p,q)
            if min(dot(tangent,unit(back,p)),dot(tangent,unit(q,ahead))) < .93:
                continue
            chain=[pts[t%n] for t in range(i,j+1)]
            xy=[project(r,p,tangent) for r in chain[1:-1]]
            if min(u for u,v in xy)<-.06*length or max(u for u,v in xy)>1.06*length:
                continue
            depth=max(abs(v) for u,v in xy)
            if not .57*PX < depth < min(3.6*PX,1.65*length):
                continue
            gap=Polygon(chain)
            if not gap.is_valid or gap.area<.48*PX**2 or gap.intersection(a).area>.002:
                continue
            yield "restore",gap,dict(paired=True,support_before=bv,support_after=av,
                depth=depth,length=length,boundary=[list(p),list(q)],
                alignment=max(map(abs,tangent)),axis="v" if abs(tangent[1])>abs(tangent[0]) else "h",
                curved=True)


def primary_and_auxiliary(a):
    yield from fragments(a)
    yield from raised_top_notch(a)
    yield from covered_bends(a)


def propose(paths,medians,labels):
    axes=[LineString(m) for m in medians]
    for i, a in enumerate(paths):
        if a.geom_type!="Polygon":
            continue
        for action,chip,ev in primary_and_auxiliary(a):
            c=chip.centroid
            x0,y0,x1,y1=chip.bounds
            span=ev["length"]
            # Paired support can restore inclined edges as well. A short
            # unsupported end must belong to the main stem, not its cap.
            if not ev["paired"]:
                if ev["alignment"]<.956:
                    continue
                ax=0 if ev["axis"]=="h" else 1
                edge=min(c.coords[0][ax]-a.bounds[ax],a.bounds[ax+2]-c.coords[0][ax])
                if edge<.87*PX or span>7*PX:
                    continue
            if action=="transfer" and chip.intersection(axes[i]).length > .08*PX:
                continue
            partners=[]
            for j,b in enumerate(paths):
                if i==j or b.geom_type!="Polygon" or b.distance(chip)>.15:
                    continue
                coverage=chip.intersection(b).area/chip.area
                if action=="restore":
                    if chip.difference(b).area>.002:
                        continue
                    contact=chip.length
                else:
                    contact=chip.boundary.intersection(b.buffer(.2,quad_segs=2)).length
                    # A border shared only along the original line is not
                    # evidence for moving a serif to the crossing stroke.
                    if coverage<.995 and contact < max(.95*PX,.25*chip.length,.59*span):
                        continue
                    if coverage<.995 and not ev["paired"] and contact<.38*chip.length:
                        continue
                if not ev["paired"] and axes[j].distance(c)>3.9*PX:
                    continue
                partners.append((coverage*chip.length+contact,j,coverage,contact))
            if not partners:
                continue
            _,j,coverage,contact=max(partners)
            if ev.get('curved'):
                name='弧边续接'
            elif ev.get('roof'):
                name='续接横头'
            elif ev["paired"]:
                name="双边续接"
            else:
                name="直段续接"
            name+=("补回" if action=="restore" else "转还")
            yield Repair(name,i,j,chip,dict(ev,action=action,
                    coverage=coverage,contact=contact,area=chip.area,
                    center=[c.x,c.y],roles=[labels[i],labels[j]]),
                (50000 if ev.get("curved") else 100000 if ev["paired"] else 0)+chip.area)


def apply_event(pathset,axis,repair):
    i,j=repair.owner,repair.neighbor
    a,b=pathset[i],pathset[j]
    chip=repair.part
    if repair.evidence["action"]=="restore":
        if chip.intersection(a).area>.003:
            return
        z,w=single(a.union(chip)),b
    else:
        if chip.difference(a).area>.003:
            return
        z,w=single(a.difference(chip)),single(b.union(chip))
    if z is None or w is None or a.union(b).symmetric_difference(z.union(w)).area>.01:
        return
    if z.symmetric_difference(a).area < .01:
        return
    if any(LineString(axis[k]).difference(p).length>.015 for k,p in ((i,z),(j,w))):
        return
    updated=list(pathset)
    updated[i],updated[j]=z,w
    return updated


def reaxis(shape,median,event):
    """A mended edge can leave a brief hook in a formerly pinched shaft.

    Interpolate between the first uninterrupted sections on each side.
    Preserve the existing trace across real corners, and keep any edit inside
    the stroke. The order and both endpoints are immutable.
    """
    ev=event.evidence
    p,q=ev["boundary"]
    t=unit(p,q)
    length=dist(p,q)
    if len(median)<3 or ev["action"]!="restore":
        return median
    center=event.part.centroid
    line=LineString(median)
    near=line.project(center)
    pad=min(7.0*PX,.8*length + 1.5*PX)
    start=max(0.,near-pad)
    end=min(line.length,near+pad)
    # At least a portion of centerline on each side must support the edit.
    if min(near-start,end-near) < .6*PX:
        return median
    left, right=line.interpolate(start),line.interpolate(end)
    a,b=left.coords[0],right.coords[0]
    if dist(a,b)<1.7*PX:
        return median
    if abs(dot(t,unit(a,b))) < .923:
        return median
    edge=LineString((a,b))
    if edge.difference(shape).length>.005:
        return median
    cumulative=[0.]
    for x,y in zip(median,median[1:]):
        cumulative.append(cumulative[-1]+dist(x,y))
    local=[v for v,d in zip(median,cumulative) if start < d < end]
    if not local:
        return median
    deviations=[Point(v).distance(edge) for v in local]
    if max(deviations)<.32*PX:
        return median
    # A real bend may have valid large deviations. A stroke being smoothed
    # needs both a new straight boundary and a modest tangent excursion.
    if max(deviations)>1.62*PX:
        return median
    orientation=unit(a,b)
    reverse=any(dot(relative(y,x),orientation)<-.05*PX
                for x,y in zip([a]+local,local+[b]))
    if not reverse and max(deviations)<.55*PX:
        return median
    nodes=[v for v,d in zip(median,cumulative) if d < start-.01]+[list(a),list(b)]
    nodes+=[v for v,d in zip(median,cumulative) if d > end+.01]
    new=LineString(nodes)
    if new.is_simple and new.difference(shape).length<.005 and new.length>.91*line.length:
        return nodes
    return median


def generate(g,labels):
    init=[shape(parse(s)) for s in g["strokes"]]
    repairs=sorted(propose(init,g["medians"],labels),key=lambda x:-x.priority)
    current=list(init)
    chosen=[]
    for r in repairs:
        if any(r.part.intersection(old.part).area>.1*min(r.part.area,old.part.area)
               for old in chosen):
            continue
        trial=apply_event(current,g["medians"],r)
        if trial is None:
            continue
        current=trial
        chosen.append(r)
    if not chosen:
        return
    touched=sorted({n for r in chosen for n in [r.owner,r.neighbor]})
    ss=list(g["strokes"])
    for i in touched:
        if init[i].symmetric_difference(current[i]).area>.002:
            ss[i]=outline(current[i])
    before=unary_union([init[i] for i in touched])
    after=unary_union([shape(parse(ss[i])) for i in touched])
    if before.symmetric_difference(after).area>.01:
        return
    mm=list(g["medians"])
    for event in chosen:
        i=event.owner
        mm[i]=reaxis(current[i],mm[i],event)
    yield chosen,dict(g,strokes=ss,medians=mm)
