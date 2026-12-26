"""Local outline and trajectory repairs using only the two incident strokes."""
from math import dist,sqrt
from shapely.geometry import LineString,Point
from bench.book.review_clean import revise,strings
from bench.book.review_join import end,from_edges,segments,equivalent,probe
from bench.book.review_evidence import poly


def return_curve(u,pu,v,pv,*,stem=False):
    """An immediate reversal fits the adjacent stroke, leaving a shared chord."""
    eu,ev=segments(u),segments(v)
    indexed={(end(ev[i-1]),end(t)):i for i,t in enumerate(ev) if t[0]=="L"}
    for i,t in enumerate(eu):
        a,b=end(eu[i-1]),end(t)
        if t[0]!="L" or (b,a) not in indexed or not (10 if stem else 22)<dist(a,b)<164:
            continue
        j=indexed[b,a]
        for before in (True,False):
            n=(i-int(before))%len(eu)
            m=eu[n:]+eu[:n]
            curve=m[0 if before else 1]
            if curve[0]!="Q" and not (stem and curve[0]=="L"):
                continue
            c=end(m[-1]) if before else end(curve)
            width=dist(a,b)
            base,tip=(b,a) if before else (a,b)
            if stem:
                far=end(m[-2] if before else m[2])
                if abs(far[0]-c[0])>.005 or c[1]-far[1]<max(40,width*1.5):
                    continue
            if not 0<dist(c,base)<width*(.44 if stem else .32) or dist(tip,c)<width*.64:
                continue
            control=(tuple(map(float,curve[1][:2])) if curve[0]=="Q"
                     else tuple((x+y)/2 for x,y in zip(c,tip)))
            chord=LineString((a,b))
            if max(chord.distance(Point(c)),chord.distance(Point(control)))>(.38 if stem else .25)*width:
                continue
            first=("L",strings(c))
            alt=[first,curve] if before else [curve,ev[j]]
            new_u=from_edges([t if before else first]+m[2:])
            new_v=from_edges(ev[:j]+alt+ev[j+1:])
            p,q=poly(u),poly(v)
            if not equivalent(p,q,new_u,new_v):
                continue
            left,right=poly(new_u),poly(new_v)
            if not left.covers(LineString(pu)) or not right.covers(LineString(pv)):
                continue
            loss=p.area-left.area
            if loss<=(.01 if stem else 2) or abs(loss-(right.area-q.area))>.04:
                continue
            return new_u,new_v,dict(kind="相邻弧边折回" if curve[0]=="Q" else "竖头细丝折回",from_tip=tip,to_base=base,
                join=c,control=control,seam=round(width,4),new_seam=round(dist(c,base),4),
                arc_chord_distance=round(chord.distance(Point(control)),4),
                moved_area=round(loss,5),footprint_error=round(((p|q)^(left|right)).area,6))


def inscribe_tip(path,line):
    """Find an integer in the local tip's tangent-aligned section."""
    a,b=line[-2:]
    if not all(x==int(x) for x in b) or dist(a,b)<20:
        return line,None
    shape=poly(path)
    axis=0 if a[1]==b[1] else 1 if a[0]==b[0] else None
    prior=shape.boundary.distance(Point(b))
    if axis is None or prior>=sqrt(.5) or not shape.covers(Point(b)):
        return line,None
    # A flush end on a broad stroke may sit close to its perpendicular cap.
    # Only an acute tip is affected in both directions normal to the axis.
    for delta in (-2,2):
        normal=b[:]
        normal[1-axis]+=delta
        if shape.covers(Point(normal)):
            return line,None
    sign=1 if a[axis]>b[axis] else -1
    for inset in range(8):
        for offset in [0,-1,1,-2,2,-3,3]:
            c=b[:]
            c[axis]+=inset*sign
            c[1-axis]+=offset
            if dist(c,b)>4 or not shape.covers(LineString((a,c))):
                continue
            after=shape.boundary.distance(Point(c))
            if after>sqrt(.5):
                return [*line[:-1],c],dict(kind="窄尖取整",before=b,after=c,
                    clearance=[round(prior,5),round(after,5)],delta=round(dist(b,c),4))
    return line,None


def diagonal_end(path,line,other):
    """Extend a straight vertical shaft ending on a diagonal when the neighbor
    contains the whole extension. Do not replace the neighbor's original arc.
    """
    if max(x for x,y in line)-min(x for x,y in line)>1 or line[0][1]-line[-1][1]<80:
        return
    outline,neighbor=poly(path),poly(other)
    l,d,r,u=outline.bounds
    w=r-l
    if not 26<w<96 or abs(line[-1][0]-(l+r)/2)>2:
        return
    edges=segments(path)
    for i,t in enumerate(edges):
        a,b=end(edges[i-1]),end(t)
        if t[0]!="L" or {a[0],b[0]}!={l,r} or min(a[1],b[1])!=d:
            continue
        if abs(a[1]-b[1])<w*1.45 or abs(a[1]-b[1])>w*2.6:
            continue
        if LineString([a,b]).difference(neighbor.boundary.buffer(.03)).length>0:
            continue
        c=(a[0] if a[1]>b[1] else b[0],d)
        new=from_edges(edges[:i]+[("L",strings(c)),t]+edges[i+1:])
        shape=poly(new)
        if shape.geom_type!='Polygon' or shape.interiors or (shape-outline-neighbor).area>.005:
            continue
        if (shape-outline).area>outline.area*.26 or (outline-shape).area>.005:
            continue
        end_pt=[line[-1][0],round(d+2)]
        new_line=line+[end_pt]
        if line[-1][1]-end_pt[1]<10 or not shape.covers(LineString(new_line)):
            continue
        return new,new_line,dict(kind="斜交口竖尾",seam=[a,b],right_angle=c,
            neighbor_area=round((shape-outline).area,3),added_ink=round((shape-outline-neighbor).area,6),
            before=line[-1],after=end_pt,extension=round(dist(line[-1],end_pt),4))


def hidden_shoulder(path,line,other,all_others):
    """Bridge two original curved edges of a shallow diagonal over a neighbor."""
    if line[0][0]-line[-1][0]<120 or line[0][1]-line[-1][1]<40:
        return
    edges=segments(path)
    for offer in probe(path,line,other):
        a,b=offer.chord
        width=b[0]-a[0]
        height=b[1]-a[1]
        if not (32<=width and 0<height<.55*width and 10<offer.depth<.65*width):
            continue
        if offer.area<=0 or offer.lost_line>0:
            continue
        e=next(i for i,t in enumerate(edges) if end(t)==a)
        f=next(i for i,t in enumerate(edges) if end(t)==b)
        left,right=edges[e],edges[(f+1)%len(edges)]
        if left[0]!="Q" or right[0]!="Q":
            continue
        prior=tuple(map(float,left[1][:2]))
        latter=tuple(map(float,right[1][:2]))
        if not prior[0]<a[0]<b[0]<latter[0]:
            continue
        slopes=[(b2[1]-b1[1])/(b2[0]-b1[0]) for b1,b2 in [(prior,a),(a,b),(b,latter)]]
        if max(slopes)-min(slopes)>.14 or min(slopes)<0:
            continue
        shape=poly(offer.path)
        change=poly(path)^shape
        lost=change
        for around in all_others:
            lost=lost-around
        if lost.area>.001:
            continue
        points=[]
        before=[]
        for p in line:
            x,y=p
            if a[0]<x<b[0]:
                section=LineString([[x,y-80],[x,y+80]])&shape
                if section.geom_type!="LineString" or section.is_empty:
                    break
                q=[x,round(section.centroid.y)]
                before.append([p,q])
                points.append(q)
            else:
                points.append(p)
        if not before or len(points)!=len(line) or not shape.covers(LineString(points)):
            continue
        return offer.path,points,dict(kind="浅撇跨过竖肩",moved_points=before,
            slopes=[round(s,4) for s in slopes],excluded_area=round(lost.area,6),**offer.details())


def rebuild(g,raw):
    out,changes=revise(g,raw,[])
    paths,lines=out["strokes"],out["medians"]
    notes=[dict(strokes=[i],kind="复原文津字形",**data) for i,data in changes.items()]
    shapes=list(map(poly,paths))
    for i in range(len(paths)):
        line,info=inscribe_tip(paths[i],lines[i])
        if info:
            lines[i]=line
            notes.append(dict(strokes=[i+1],**info))
        for j in range(len(paths)):
            if i==j or not shapes[i].intersects(shapes[j]):
                continue
            joint=return_curve(paths[i],lines[i],paths[j],lines[j])
            if joint:
                paths[i],paths[j],entry=joint
                notes.append(dict(strokes=[i+1,j+1],**entry))
                shapes[i],shapes[j]=poly(paths[i]),poly(paths[j])
            fix=diagonal_end(paths[i],lines[i],paths[j])
            if not fix:
                fix=hidden_shoulder(paths[i],lines[i],paths[j],shapes[:i]+shapes[i+1:])
            if fix:
                paths[i],lines[i],entry=fix
                notes.append(dict(strokes=[i+1],neighbor=j+1,**entry))
                shapes[i]=poly(paths[i])
    return out,notes
