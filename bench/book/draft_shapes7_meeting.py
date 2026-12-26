"""Corners of a crossbar, an upright and an overlapping oblique pen."""
from shapely.geometry import box,LineString,Point
from shapely.ops import unary_union
from draft_shapes7_geometry import straight_median,bends,produce,edges,single,PX,scope
from draft_shapes7_flank import bridge
from draft_shapes4_exchange import direct_boundary
from draft_shapes4_restore import perimeter_chords
from draft_ownership_geometry import shape,parse


def upper_join(upright,cross,initial,slant,shaft):
    """Place the crossbar against an exposed upright under a diagonal."""
    left,y=initial.coords[0]
    h=shaft.coords[0][0]
    if not -4*PX<=left-h<=10*PX:return
    edges_h=[(k,a,b)for k,a,b in edges(cross,False) if abs(y-k)<3.3*PX and a<=left+10*PX]
    above=[v for v in edges_h if v[0]>y]
    below=[v for v in edges_h if v[0]<y]
    if not above or not below:return
    high,A,B=min(above)
    low,C,D=max(below)
    if not 1.1*PX<high-low<4.8*PX:return
    if min(B,D)-max(A,C)<3*PX:return
    for x,lo,hi in edges(upright,True):
        if not .8*PX<x-h<4.2*PX:continue
        if not low-6*PX<hi<high+6*PX:continue
        far=max(A,C)+1.2*PX
        if not x+.45*PX<far<x+12*PX:continue
        old=unary_union([slant,upright,cross])
        zone=box(x,low,far,high)
        if zone.difference(old).area>.005:continue
        crop=box(x-10*PX,low-1.7*PX,x,high+1.7*PX)
        scrap=cross.intersection(crop)
        if scrap.area>.11*cross.area:continue
        bar=single(cross.difference(crop).union(zone))
        if bar is None:continue
        moved=cross.symmetric_difference(bar)
        if not .17*PX**2<moved.area<min(20*PX**2,.19*cross.area):continue
        if not .45*PX**2<moved.intersection(slant).area:continue
        if moved.difference(old).area>.003:continue
        yield moved,bar,scrap


def possibilities(labels,paths,axes):
    for i,a in enumerate(paths):
        if a.geom_type!="Polygon":continue
        for j,b in enumerate(paths):
            if i==j or b.geom_type!="Polygon":continue
            if a.distance(b)>.01:continue
            if labels[i] in ("撇折","平撇","横撇") and labels[j] in ("点","捺","弯钩","撇"):
                for patch,p,q in [*direct_boundary(a,b),*perimeter_chords(a,b)]:
                    yield i,j,"将短斜交缝接到原墨两侧",patch,{i:p,j:q}
            if labels[i] not in ("横撇","平撇","撇") or labels[j]!="竖":continue
            for k,c in enumerate(paths):
                if labels[k] not in ("横","横折","横折钩") or i==k or j==k:continue
                if c.geom_type!="Polygon" or c.distance(a)>.01:continue
                for m,bar,scrap in upper_join(b,c,axes[k],a,axes[j]):
                    target=unary_union([b,c])
                    versions=[(m,a),*bends(a,b),*bridge(a,target)]
                    for piece,p in versions:
                        lost=scrap.difference(p.union(b))
                        aa=p if lost.area<.003 else p.union(lost)
                        change=piece.union(m)
                        yield i,k,"沿竖边补齐横首及上跨撇身",change,{i:aa,j:b,k:bar}
                        for changed,clip in flush_bar(bar,axes[k],aa.union(b)):
                            yield i,k,"复原横底直边与撇身",change.union(clip),{i:aa,j:b,k:changed}


def flush_bar(bar,axis,under):
    x,y=axis.coords[0]
    pts=[(a,t,r)for a,t,r in edges(bar,False)if y-4*PX<a<y and t<x+11*PX]
    for bottom,L,R in pts:
        if R-L<4*PX:continue
        frame=box(bar.bounds[0]-.1,bottom-3*PX,min(R-.2,max(L+1,x+7*PX)),bottom)
        moved=bar.intersection(frame)
        if not .06*PX**2<moved.area<min(.06*bar.area,5*PX**2):continue
        if moved.difference(under).area>.005:continue
        if moved.intersects(axis): continue
        yield bar.difference(frame),moved


def generate(g,labels):
    for events,option in produce(g,labels,possibilities):
        first=events[0]["owner"]-1
        if labels[first] in ("横撇","撇") and len(events)>1 and g["strokes"][first]!=option["strokes"][first]:
            base=shape(parse(option["strokes"][first]))
            option["medians"][first]=straight_median(g["medians"][first],base,events[0]["center"])
        for e in events:
            n=e["neighbor"]-1
            if labels[n] not in ("横","横折","横折钩"):continue
            m=option["medians"][n]
            p=shape(parse(option["strokes"][n]))
            left=p.bounds[0]
            if m[0][0]-left>.45*PX and m[0][0]-left<8.8*PX:
                path=[[left,m[0][1]],*m]
                trial=LineString(path)
                if trial.is_simple and trial.difference(p).length<.002:
                    option["medians"][n]=path
        yield events,option


if __name__=="__main__":
    from draft_shapes7_scan import build
    build(generate,"junction","joins","join")
