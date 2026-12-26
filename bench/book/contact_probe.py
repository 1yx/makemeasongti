"""Measure the two pen paths around every ink-to-ink contact."""
from pathlib import Path
from itertools import combinations
from shapely.geometry import Point,LineString
from shapely.ops import linemerge
from engine.outlines import parse,shape
from bench.book.independent import read,save

PX=100/1024
def xy(x):
    return round(x*PX,2)

def spans(a):
    if a.is_empty:
        return []
    if a.geom_type=="LineString":
        return [a] if a.length>.01 else []
    return [p for part in getattr(a,"geoms",[])for p in spans(part)]


def pieces(a):
    if a.is_empty:
        return []
    if a.geom_type=="Polygon":
        return [a] if a.area>1 else []
    return [p for part in getattr(a,"geoms",[])for p in pieces(part)]


def contact(a,b,x,y):
    zone=a.intersection(b)
    area=zone.area
    if area<.05 and zone.length<1:
        return
    def penetrates(line,other):
        points=map(Point,[line.coords[0],line.coords[-1]])
        depths=[p.distance(other.boundary)if other.contains(p)else -p.distance(other)for p in points]
        return max(depths)
    depths=[xy(penetrates(line,other)) for line,other in ((x,b),(y,a))]
    pieces_here=pieces(zone)
    on=[xy(z.intersection(zone).length)for z in (x,y)]
    depths2=[min(z.project(zone.centroid),z.length-z.project(zone.centroid))
             for z in (x,y)]
    ext=[xy(q)for q in depths2]
    shape=round(area/(zone.minimum_rotated_rectangle.area+.00001),2)
    setback=[]
    for m,p in ((x,b),(y,a)):
        l=m.intersection(p)
        parts=spans(l)
        if not parts:
            setback.append(None)
            continue
        distances=[m.project(Point(point))for part in parts for point in part.coords]
        setback.append(xy(min(min(distances),m.length-max(distances))))
    support=[max([c.area for c in pieces(p.difference(q))],default=0)for p,q in ((a,b),(b,a))]
    through=[round((p.area-z-area)*PX**2,2)for p,z in zip((a,b),support)]
    return dict(area=round(area*PX**2,2),depths=depths,ext=ext,on=on,through=through,
                shape=shape,setback=setback,n=len(pieces_here),span=xy(zone.length))


def joints(g):
    p=[shape(parse(s))for s in g["strokes"]]
    m=[LineString(x)for x in g["medians"]]
    for i,j in combinations(range(len(p)),2):
        if not p[i].intersects(p[j]):
            continue
        q=contact(p[i],p[j],m[i],m[j])
        if q:
            yield (i+1,j+1),q


if __name__=="__main__":
    index=[]
    for row in read("contrast/manifest.json"):
        g=read(row["file"])
        hits=[[i,j,q]for (i,j),q in joints(g)]
        index.append(dict(group=row["group"],char=row["char"],focus=row["focus"],contacts=hits))
    save(Path("contrast/contact-probe.json"),index)
