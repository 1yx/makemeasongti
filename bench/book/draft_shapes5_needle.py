"""Return narrow hidden points to an adjacent shoulder without losing ink."""
from shapely.geometry import Polygon,Point
from shapely.ops import unary_union
from draft_shapes4_exchange import produce
from draft_shapes4_extra import contiguous
from draft_shapes5_joint import joined
from draft_shapes5_geometry import curved_hinge,scope,PX,single
from draft_shapes2_geometry import unit,dot,dist


def shards(poly,axis):
    vv=list(poly.exterior.simplify(.04).coords)[:-1]
    for t,p in enumerate(vv):
        a,b=vv[t-1],vv[(t+1)%len(vv)]
        if min(dist(a,p),dist(b,p))<.40*PX:continue
        if dot(unit(p,a),unit(p,b))<.79:continue
        if dist(a,p)>dist(b,p):a,b=b,a
        if not .55*PX<dist(a,p)<4.25*PX:continue
        if min(Point(p).distance(Point(axis.coords[j]))for j in (0,-1))>4.5*PX:continue
        dx,dy=unit(p,b)
        length=dist(p,a)
        q=(p[0]+dx*length,p[1]+dy*length)
        piece=Polygon([a,p,q])
        if not piece.is_valid or not .008*PX**2<piece.area<.042*poly.area:continue
        if piece.difference(poly).area>.01:continue
        yield piece


def needle_events(i,a,paths,axes,base):
    for part in shards(a,axes[i]):
        for j,b in base.items():
            if i==j or not contiguous(part,b):continue
            for receiving in joined(a,b,part):
                yield i,j,"接回交缝窄尖",part,{**base,i:a.difference(part),j:receiving}


def proposals(names,paths,axes):
    for i,a in enumerate(paths):
        if a.geom_type!="Polygon":continue
        for j,b in enumerate(paths):
            if i==j or b.geom_type!="Polygon" or a.distance(b)>.01:continue
            yield from needle_events(i,a,paths,axes,{i:a,j:b})
        if names[i] not in ("弯钩","斜钩","竖钩"):continue
        for _,j,name,notch,group in curved_hinge(i,a,paths,names,axes):
            parts={k:single(obj)for k,obj in group.items()}
            if any(z is None for z in parts.values()):continue
            for k,b in parts.items():
                if k==i:continue
                for _,_,kind,area,edits in needle_events(k,b,paths,axes,parts):
                    if area.distance(notch)>1.9*PX:continue
                    yield i,j,"同时复原弯钩和斜笔接面",notch.union(area),edits


def generate(g,names):
    yield from produce(g,names,proposals)


if __name__=="__main__":
    from draft_shapes5 import OUT,read
    from draft_shapes4_scan import scan,sheet
    queue=read(OUT/"queue.json")
    focus=read(OUT/"tips-focus.json")
    sub={k:row for k,row in queue.items()if k in focus}
    scan("point",generate,sub,root=OUT)
    sheet("point","points","point",sub,root=OUT)
    panels=read(OUT/"plates/points.json")
    for page in sorted({s["sheet"] for row in panels.values()for s in row}):
        print(page,"".join(k for k,v in panels.items() if any(z["sheet"]==page for z in v)))
