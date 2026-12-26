"""Local side-wall proposals for touching strokes, independent of all test gates.

An exposed vertical side, the common boundary of two contacting strokes and
the visible crossing of three legs are the only anchors. No character codes
or long pen sequences are accepted. Proposals stay separate until review.
"""
from itertools import product
from shapely import get_coordinates
from shapely.geometry import Polygon,box,LineString,Point
from shapely.ops import unary_union
from draft_ownership_geometry import PX,single
from draft_shapes2_detail import edges,polygons
from draft_shapes3_geometry import scope
from draft_shapes4_extra import contiguous
from draft_shapes4_exchange import produce,flank_patches
from draft_shapes4_restore import perimeter_chords


def oblique_foot(a,b,line):
    """A short horizontal ledge wholly hidden by a sloping stroke."""
    overlap=a.intersection(b)
    if overlap.is_empty or not .002*PX**2<overlap.area<2.8*PX**2:return
    if overlap.bounds[1]<a.bounds[3]-10*PX:return
    aa=single(a.difference(b))
    if aa is None or line.difference(aa).length>.008:return
    if not all(scope(z)<3.3*PX for z in polygons(overlap)):return
    if len(list(polygons(overlap)))>4:return
    yield overlap,aa,b


def small_branch(a,b,line,vertical):
    """Extraneous ink outside a measured shaft side at the root of a branch."""
    axis=int(vertical)
    ref=.5*(line.bounds[1-axis]+line.bounds[3-axis])
    for v,p,q in edges(a,vertical):
        if q-p<3.8*PX or not .4*PX<abs(ref-v)<5.2*PX:continue
        sign=1 if v>ref else -1
        cut=box(v,-240,v+sign*175,1400) if vertical else box(-240,v,1400,v+sign*175)
        for piece in polygons(a.intersection(cut)):
            if not .007*PX**2<piece.area<.13*a.area or scope(piece)>15.*PX:continue
            x0,y0,x1,y1=piece.bounds
            if min(x1-x0,y1-y0)>4.5*PX:continue
            if piece.intersection(line).length>.08*PX:continue
            if not contiguous(piece,b):continue
            if piece.bounds[axis+2]>a.bounds[axis+2]-.02*PX:continue
            aa=a.difference(piece)
            bb=b.union(piece)
            yield piece,aa,bb
            yield piece,aa,bb.difference(aa)


def contact_points(a,b):
    cross=a.boundary.intersection(b.boundary)
    if cross.is_empty and a.distance(b)<.1:
        cross=a.boundary.intersection(b.buffer(.16))
    return [tuple(p)for p in get_coordinates(cross)]


def end_triple(a,b,c,axis):
    """Stem end (a), adjacent horizontal (b), and an outgoing diagonal (c)."""
    x,y,X,Y=a.bounds
    if a.distance(b)>.03 or a.distance(c)>.03 or b.distance(c)>.07:return
    if b.bounds[1]>y+6*PX or b.bounds[3]<y:return
    if not y-1.5*PX<c.bounds[3]<y+6.1*PX:return
    left=contact_points(a,c)
    right=contact_points(b,c)
    if not left or not right:return
    middle=axis.coords[-1][0]
    sides={v for v,p,q in edges(a,True) if .7*PX<v-middle<4.3*PX and p<y+10*PX}
    for v in sides:
        foot=box(x-1,y-1,v,y+8.4*PX)
        piece_b=single(b.intersection(foot))
        if piece_b is None or piece_b.area>.16*b.area:continue
        for p,q in product(left,right):
            if not .3*PX<q[0]-p[0]<6.3*PX or abs(p[1]-q[1])>3.2*PX:continue
            slope=(q[1]-p[1])/(q[0]-p[0])
            x0,x1=x-1,v+.36*PX
            y0=p[1]+slope*(x0-p[0])
            y1=p[1]+slope*(x1-p[0])
            top=max(y0,y1,Y)+1
            mask=Polygon([(x0,y0),(x1,y1),(x1,top),(x0,top)])
            piece_c=single(c.intersection(mask))
            if piece_c is None or piece_c.area>.19*c.area or scope(piece_c)>6.8*PX:continue
            combined=unary_union([piece_b,piece_c])
            yield combined,a.union(combined),b.difference(piece_b),c.difference(piece_c)


def curved_hinge(i,a,paths,labels,axes):
    """Bridge an indentation occupied by a pair of diagonal roots."""
    for mode,notch in flank_patches(a):
        if mode!="notch" or scope(notch)>8*PX:continue
        adjacent={j:b for j,b in enumerate(paths) if j!=i and b.intersection(notch).area>.01}
        if not 1<=len(adjacent)<=3:continue
        support=unary_union(list(adjacent.values()))
        if notch.difference(support).area>.005:continue
        aa=a.union(notch)
        for j,b in adjacent.items():
            if labels[j] not in ("捺","点","撇","平撇"):continue
            bb=b.difference(aa)
            yield i,j,"让斜笔沿钩缘起笔",notch,{i:aa,**adjacent,j:bb}
            for k,c in adjacent.items():
                if k==j or b.distance(c)>.02:continue
                yield i,j,"区分交会的两斜笔",notch,{i:aa,**adjacent,j:bb.difference(c),k:c.difference(aa)}


def supported_edit(labels,paths,axes):
    for i,a in enumerate(paths):
        if a.geom_type!="Polygon":continue
        if labels[i] in ("竖钩","弯钩","斜钩"):
            yield from curved_hinge(i,a,paths,labels,axes)
        for j,b in enumerate(paths):
            if i==j or b.geom_type!="Polygon" or a.distance(b)>.03:continue
            if labels[i]=="竖" and labels[j] in ("平撇","横撇"):
                for p,aa,bb in oblique_foot(a,b,axes[i]):
                    yield i,j,"去除斜笔内重复的短平肩",p,{i:aa,j:bb}
            if labels[i] in ("竖","横") and labels[j] in ("撇","平撇","捺","点"):
                for p,aa,bb in small_branch(a,b,axes[i],labels[i]=="竖"):
                    yield i,j,"按侧缘归还细长旁枝",p,{i:aa,j:bb}
                for p,aa,bb in perimeter_chords(a,b,allow_shared=True):
                    yield i,j,"重叠斜笔移至竖边",p,{i:aa,j:bb}
            if labels[i]=="竖" and labels[j]=="横":
                for k,c in enumerate(paths):
                    if labels[k] not in ("撇","平撇"):continue
                    for p,aa,bb,cc in end_triple(a,b,c,axes[i]):
                        yield i,j,"依两边原墨恢复竖脚",p,{i:aa,j:bb,k:cc}


def generate(g,names):
    yield from produce(g,names,supported_edit)
