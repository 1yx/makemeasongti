"""Recover the buried continuation of two parallel straight side bearings.

At a transverse overlap a type designer may change the width. Preserve the
width at *both* exposed ends. Never lengthen either brush stroke into white
space or replace a quadratic. Computation uses neither glyph ids nor reports.
"""
from math import dist
from shapely.geometry import LineString,Point
from bench.book.review_evidence import poly
from bench.book.review_join import segments,from_edges,end
from bench.book.review_clean import strings,revise
from bench.book.review_restore import return_curve


def covered_start(start,stop,shape):
    """Nearest point on the adjacent stroke walking back from a covered end."""
    if shape.distance(Point(stop))>1e-5:
        return
    cut=LineString([start,stop]).intersection(shape)
    if cut.is_empty:
        return stop
    for part in getattr(cut,"geoms",[cut]):
        if part.geom_type=="LineString" and part.distance(Point(stop))<1e-5:
            return max(part.coords,key=lambda p:dist(p,stop))
    return stop


def pulls(edges):
    n=len(edges)
    for i,t in enumerate(edges):
        if t[0]!="L":
            continue
        a,b=end(edges[i-1]),end(t)
        axis=0 if a[1]==b[1] else 1 if a[0]==b[0] else None
        if axis is None or dist(a,b)<8:
            continue
        normal=1-axis
        for h in range(2,min(12,n-1)):
            if edges[(i+h-1)%n][0]!="L":
                break
            later=edges[(i+h)%n]
            if later[0]!="L":
                break
            c,d=end(edges[(i+h-1)%n]),end(later)
            if c[normal]!=d[normal] or (d[axis]-c[axis])*(b[axis]-a[axis])<=0:
                continue
            if dist(c,d)<8 or abs(c[normal]-b[normal])>24 or abs(c[axis]-b[axis])>129:
                continue
            yield i,h,axis,a,b,c,d


def shorten(path,line,nearby):
    segments_list=segments(path)
    for i,h,axis,a,b,c,d in pulls(segments_list):
        rotate=segments_list[i:]+segments_list[:i]
        old=[end(e) for e in rotate[:h]]
        normal=1-axis
        for j,neighbor in nearby:
            left=covered_start(a,b,neighbor)
            if left is None:
                continue
            right=covered_start(d,c,neighbor)
            if right is None:
                continue
            advance=right[axis]-left[axis]
            if advance*(b[axis]-a[axis])<=0 or not 1<abs(advance)<146:
                continue
            if abs(left[normal]-right[normal])>.55*abs(advance):
                continue
            if any(neighbor.distance(Point(z))>.01 for z in old):
                continue
            link=LineString((left,right))
            deviation=max(link.distance(Point(z))for z in old)
            if not .04<deviation<46:
                continue
            changed=[]
            for p in (left,right):
                if not changed and dist(a,p)<1e-6 or dist(d,p)<1e-6:
                    continue
                changed.append(("L",strings(p)))
            draft=from_edges(changed+rotate[h:])
            p,q=poly(path),poly(draft)
            if q.geom_type!="Polygon" or q.interiors or q.is_empty or not q.is_valid:
                continue
            delta=p^q
            if delta.area<.005 or delta.area>2400 or (delta-neighbor).area>.00001:
                continue
            trajectory=LineString(line)
            if not q.covers(trajectory):
                continue
            return draft,dict(neighbor=j+1,kind="平行直边交口",direction="横" if axis==0 else "竖",
                support=[a,b,c,d],old=old,chord=[left,right],max_deviation=round(deviation,5),
                offset=round(abs(left[normal]-right[normal]),5),span=round(abs(advance),4),
                adjusted_area=round(delta.area,6),outside_neighbor=round((delta-neighbor).area,8),
                centerline_change=0)
    return None


def hidden_crest(path,line,nearby):
    """Recover a join when a terminal rising shoulder touches a vertical.

    The horizontal ink band may meet the shoulder just inside the neighboring
    vertical shaft. Its shoulder exits into open air, so it must be retained.
    """
    edges=segments(path)
    n=len(edges)
    for i,t in enumerate(edges):
        if t[0]!="L":
            continue
        a,b=end(edges[i-1]),end(t)
        if a[1]!=b[1] or b[0]-a[0]<10:
            continue
        rotate=edges[i:]+edges[:i]
        for h in range(1,min(10,n-2)):
            if rotate[h][0]!="L" or rotate[h+1][0]!="L":
                break
            c,d=end(rotate[h]),end(rotate[h+1])
            rise=c[1]-b[1]
            if not -4<rise<5 or d[0]-c[0]<12 or d[1]-c[1]<15 or c[0]<b[0]:
                continue
            mids=[end(q)for q in rotate[:h]]
            if any(x>c[0] or abs(y-b[1])>4 for x,y in mids):
                continue
            for j,neighbor in nearby:
                left=covered_start(a,b,neighbor)
                if left is None or dist(a,left)<3 or not 30<c[0]-left[0]<105:
                    continue
                if neighbor.boundary.distance(Point(c))>.001 or neighbor.distance(Point(d))<3:
                    continue
                new=from_edges([("L",strings(left)),*rotate[h:]])
                p,q=poly(path),poly(new)
                delta=p^q
                if (q.geom_type!="Polygon" or q.interiors or not q.covers(LineString(line))
                    or delta.area<.005 or (delta-neighbor).area>.00001):
                    continue
                return new,dict(kind="横尾斜肩",neighbor=j+1,chord=[left,c],
                    old=mids,exit=d,rise=round(rise,5),adjusted_area=round(delta.area,6),
                    outside_neighbor=round((delta-neighbor).area,8),centerline_change=0)


def micro_seam(path,line,nearby):
    """Restore a shared contact represented by a very short polygon loop."""
    edges=segments(path)
    n=len(edges)
    for i,t in enumerate(edges):
        if t[0]!="L":
            continue
        a=end(edges[i-1])
        rotate=edges[i:]+edges[:i]
        for h in range(1,min(4,n-2)):
            if rotate[h][0]!="L":
                break
            b=end(rotate[h])
            if not .2<dist(a,b)<36:
                continue
            mids=[end(e) for e in rotate[:h]]
            chord=LineString([a,b])
            dev=max(chord.distance(Point(p)) for p in mids)
            if not .004<dev<.5:
                continue
            for j,other in nearby:
                if other.distance(Point(a))>.0001 or other.distance(Point(b))>.0001:
                    continue
                if chord.difference(other.boundary.buffer(.0001)).length>.0002:
                    continue
                p=poly(path)
                new=from_edges(rotate[h:])
                q=poly(new)
                diff=p^q
                if (q.geom_type!="Polygon" or q.interiors or not q.covers(LineString(line))
                    or diff.area<.00001 or (diff-other).area>.00001):
                    continue
                return new,dict(kind="共边微折",neighbor=j+1,old=mids,chord=[a,b],
                    max_deviation=round(dev,5),adjusted_area=round(diff.area,6),
                    outside_neighbor=round((diff-other).area,8),centerline_change=0)


def pass_over(g,raw):
    out,orig=revise(g,raw,[])
    paths,lines=out["strokes"],out["medians"]
    notes=[dict(strokes=[i],kind="复原文津字形",**info) for i,info in orig.items()]
    shapes=list(map(poly,paths))
    for i,line in enumerate(lines):
        if " M " in paths[i]:
            continue
        for j,other in enumerate(shapes):
            if j==i or not shapes[i].intersects(other) or " M " in paths[j]:
                continue
            joint=return_curve(paths[i],line,paths[j],lines[j],stem=True)
            if joint:
                paths[i],paths[j],info=joint
                notes.append(dict(strokes=[i+1,j+1],**info))
                shapes[i],shapes[j]=poly(paths[i]),poly(paths[j])
        for _ in range(16):
            neighbors=[(j,s) for j,s in enumerate(shapes) if i!=j and shapes[i].intersects(s)]
            proposal=(micro_seam(paths[i],line,neighbors) or shorten(paths[i],line,neighbors)
                      or hidden_crest(paths[i],line,neighbors))
            if not proposal:
                break
            paths[i],proof=proposal
            shapes[i]=poly(paths[i])
            notes.append(dict(strokes=[i+1],**proof))
        else:
            raise ValueError("局部连接迭代未稳定")
    return out,notes


def rebuild(g,raw):
    out,events=pass_over(g,raw)
    for _ in range(4):
        if not events:
            break
        test,extra=pass_over(out,raw)
        if not extra:
            break
        events+=extra
        out=test
    else:
        raise ValueError("交口交替恢复未收敛")
    return out,events
