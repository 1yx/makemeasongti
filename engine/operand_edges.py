"""Use exposed edges to disambiguate repeated bars and touching diagonals."""
from math import dist

from shapely.geometry import LineString
from shapely.ops import split, unary_union


def separate(poly, a, b, axis):
    pieces = split(poly, LineString([a, b])).geoms
    if len(pieces) != 2:
        raise ValueError("ambiguous edge")
    return sorted(pieces, key=lambda p: -p.centroid.coords[0][axis])


def stacked_bars(parts):
    # A vertical carries three horizontal arms and ends on the longer base.
    # Its last two arms can be mapped to the previous line by the template.
    ink = unary_union(parts)
    if ink.geom_type != "Polygon" or ink.interiors:
        return
    pts = list(ink.simplify(.01).exterior.coords)
    rails = sorted((sorted([a,b]) for a,b in zip(pts,pts[1:])
                    if abs(a[1]-b[1]) < .01 and abs(a[0]-b[0]) > 45),
                   key=lambda ab: (-ab[0][1], ab[0][0]))
    if len(rails) != 10:
        return
    joins = [(rails[n][0],rails[n+1][0]) for n in (0,2,4)]
    x = joins[0][1][0]
    if not (all(18 < a[1]-b[1] < 46 and abs(b[0]-x)<.01 and 0<=a[0]-x<18
                for a,b in joins) and all(abs(a[0]-x)<.01 for a,b in joins[1:])):
        return
    left,right = rails[6][1],rails[7][0]
    start,end = rails[8][1],rails[9][0]
    if not (abs(left[1]-right[1])<.01 and abs(start[1]-end[1])<.01
            and abs(right[0]-x)<.01 and 35<x-left[0]<100
            and 18<left[1]-start[1]<46 and 35<end[0]-start[0]<120):
        return
    result = [None]*6
    try:
        for n,(a,b) in zip((0,2,3),joins):
            result[n],ink = separate(ink,a,b,0)
        result[1],ink = separate(ink,left,right,1)
        result[4],result[5] = separate(ink,start,end,1)
    except ValueError:
        return
    return result


def water_contact(ti, dot):
    # A very short contact can fall below the minimum bridge length.
    # Find two *non-adjacent* boundary points, one on each side of the neck.
    if ti.geom_type != "Polygon" or dot.geom_type != "Polygon" or ti.interiors:
        return
    pts = list(ti.simplify(.1).exterior.coords)[:-1]
    for i,a in enumerate(pts):
        for j in range(i+3, min(i+len(pts)-2,len(pts))):
            b = pts[j]
            if not .1 < dist(a,b) < 4 or min(a[1],b[1]) < dot.bounds[3]:
                continue
            if not ti.covers(LineString([a,b])):
                continue
            try:
                tip, body = separate(ti,a,b,0)
            except ValueError:
                continue
            if not (.1 < tip.area/ti.area < .45 and tip.bounds[1] < a[1]-80
                    and tip.boundary.intersection(dot.boundary).length > 20):
                continue
            joined = dot.union(tip)
            if joined.geom_type == "Polygon" and not joined.interiors:
                yield body, joined


def lower_enclosure(ink, names):
    """Anchor an enclosing operand on its 2x2 grid, return and detached mark."""
    if (names[:9] != ["撇","竖","横折","横","横","撇","竖弯钩","撇折","点"]
            or len(names)<=9 or ink.geom_type != "MultiPolygon" or len(ink.geoms) != 3):
        return
    main, inner, mark = sorted(ink.geoms, key=lambda p: -p.area)
    if len(main.interiors)!=4 or mark.interiors or inner.interiors:
        return
    cells = sorted([r.bounds for r in main.interiors],key=lambda b:b[0])
    left,right = cells[:2],cells[2:]
    floor = min(b[1] for b in cells)
    roof = max(b[3] for b in cells)
    if (max(b[2] for b in left) >= min(b[0] for b in right)
            or mark.bounds[3] >= floor or inner.centroid.x < main.centroid.x):
        return
    pts = list(main.exterior.coords)
    top = [(x,y) for x,y in pts if y>=floor and (x<=left[0][0] or x>=right[-1][2])]
    levels = {y for (x,y),(u,v) in zip(pts,pts[1:])
              if abs(y-v)<.01 and abs(x-u)>30 and 18<floor-y<45}
    if len(levels)!=1:
        return
    base = levels.pop()
    bottom = [(x,y) for x,y in pts if y<base and x>=min(b[0] for b in right)]
    if not top or not bottom:
        return
    grid = (min(x for x,y in top), base, max(x for x,y in top), max(y for x,y in top))
    if grid[3] < roof or grid[2] > inner.centroid.x:
        return
    return [(0,6,grid), (6,7,(min(x for x,y in bottom),min(y for x,y in bottom),main.bounds[2],base)),
            (7,9,mark.bounds)]
