"""Recover the two crossings of a falling fold and a horizontal hook."""
from shapely.geometry import LineString, Polygon
from shapely.geometry.polygon import orient


def double_crossing(fall, hook):
    ink = fall.union(hook)
    if ink.geom_type != "Polygon" or len(ink.interiors) != 1:
        return
    corners = list(ink.interiors[0].simplify(.01).coords)[:-1]
    if len(corners) != 4:
        return
    lower, upper = sorted(corners, key=lambda p:p[1])[:2], sorted(corners, key=lambda p:p[1])[2:]
    bl, br = sorted(lower)
    tl, tr = sorted(upper)
    if not (abs(bl[1]-br[1]) < .01 and abs(tl[1]-tr[1]) < .01
            and abs(tr[0]-br[0]) < .01 and tr[0]-tl[0] > 50
            and tl[1]-bl[1] > 55 and 0 < tl[0]-bl[0] < tl[1]-bl[1]):
        return
    ring = list(orient(ink, -1).exterior.coords)[:-1]
    rails = [(a,b) for a,b in zip(ring,ring[1:]+ring[:1])
             if abs(a[1]-b[1]) < .01 and abs(a[0]-b[0]) > 28]
    # Read the opposite shores of each gap from real horizontal edges.
    def unique(points):
        if len(points) != 1:
            raise ValueError
        return points[0]
    try:
        a = unique([p for p,q in rails if abs(p[1]-tl[1]) < .01 and p[0]>q[0]
                    and 32 < tl[0]-p[0] < 100])
        b = unique([q for p,q in rails if 18 < q[1]-tl[1] < 46 and p[0]<q[0]
                    and 0 < q[0]-a[0] < 30])
        c = unique([p for p,q in rails if abs(p[1]-b[1]) < .01 and q[0]>p[0]
                    and 0 < p[0]-tl[0] < 30])
        g = unique([p for p,q in rails if abs(p[1]-br[1]) < .01 and q[0]>p[0]
                    and 32 < p[0]-br[0] < 100])
        h = unique([p for p in ring if abs(p[0]-g[0]) < .01 and 18 < g[1]-p[1] < 46])
        e = unique([p for p,q in rails if abs(p[1]-h[1]) < .01 and p[0]>q[0]
                    and abs(p[0]-br[0]) < .01])
        def arc(p,q):
            i,j = ring.index(p),ring.index(q)
            return ring[i:j+1] if i<j else ring[i:]+ring[:j+1]
        first = Polygon(arc(b,c) + [tl,bl] + arc(g,h) + arc(e,a))
        second = Polygon(arc(a,b) + arc(c,g) + arc(h,e) + [tr])
    except ValueError:
        return
    if not first.is_valid or not second.is_valid:
        return
    expected = Polygon([a,b,c,tl]).union(Polygon([br,g,h,e]))
    if (expected.is_valid and first.intersection(second).symmetric_difference(expected).area < .001
            and first.union(second).symmetric_difference(ink).area < .001):
        return first,second


def notch_repairs(p, other, vertical):
    """The other stroke must account for all ink in a triangular notch."""
    pts = list(p.simplify(.01).exterior.coords)[:-1]
    axis = int(vertical)
    normal = 1-axis
    for i, tip in enumerate(pts):
        a,b = pts[i-1],pts[(i+1)%len(pts)]
        lo,hi = sorted((a[axis],b[axis]))
        rail = a[normal]
        if not (abs(b[normal]-rail)<.01 and lo<tip[axis]<hi
                and 3<abs(tip[normal]-rail)<40
                and all(abs(q[normal]-rail)<.01 for q in (pts[i-2],pts[(i+2)%len(pts)]))):
            continue
        wedge = Polygon([a,tip,b])
        if wedge.intersection(p).area > .001 or wedge.difference(other).area > .001:
            continue
        if vertical:
            # Both arms continue through the crossing. Keep both complete.
            if 18<hi-lo<46 and other.covers(LineString([(rail-55,tip[1]),(rail+55,tip[1])])):
                yield p.union(wedge),other
        else:
            # A stem ending at a horizontal needs a single flat seat.
            if not (35<hi-lo<100 and 0<tip[1]-rail<20 and abs(other.bounds[3]-tip[1])<.01
                    and abs(other.bounds[0]-lo)<.01 and abs(other.bounds[2]-hi)<.01):
                continue
            if other.boundary.buffer(.01).covers(LineString([a,tip,b])):
                yield p.union(wedge),other.difference(wedge)
