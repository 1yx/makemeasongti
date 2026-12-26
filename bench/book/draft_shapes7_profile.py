"""Dimensionless and display-size measurements for inspected joins, not a gate."""
from draft_shapes7 import BOOK,OUT,read,write,digest
from draft_shapes_plates import load_source
from draft_shapes7_geometry import PX,edges,single,get_parts,dot,dist,unit,LineString,Point,Polygon,box,linemerge,pairs
from engine.outlines import shape,parse


def tidy(x):
    return round(x,3)


def summary(k,ids,q,table):
    g=load_source(k,q[k])
    i,j=ids[0]-1,ids[1]-1
    paths=[shape(parse(s)) for s in g["strokes"]]
    axes=[LineString(m)for m in g["medians"]]
    labels=[m[0]for m in table[k]["sequence"]]
    a,b=paths[i],paths[j]
    m=axes[i]
    print(k,ids,labels[i],labels[j],"shared",tidy(a.intersection(b).area/PX**2),"size",tidy(a.area/PX**2))
    from shapely.ops import unary_union
    for u,v,name,part,edits in pairs(labels,paths,axes):
        print(name,"shape",[(p.geom_type,single(p)is not None,len(list(get_parts(p))),tidy(axes[h].difference(p).length))for h,p in edits.items()],
              "union",round(unary_union(list(edits.values())).symmetric_difference(paths[u].union(paths[v])).area,4))
    if labels[i].startswith("竖"):
        point=m.coords[0]
        print("shaft",tidy((m.bounds[2]-m.bounds[0])/PX),[(tidy((x-point[0])/PX),tidy((a.bounds[3]-h)/PX),tidy((h-l)/PX))for x,l,h in edges(a,True)])
        print("shoulder",[(tidy((p[0]-point[0])/PX),tidy((a.bounds[3]-p[1])/PX))for p in a.exterior.simplify(.1).coords if p[1]>a.bounds[3]-5*PX][:10])
    line=LineString(a.exterior.coords)
    clipped=[z for z in get_parts(line.intersection(b.buffer(.001)))if z.geom_type=="LineString"]
    if len(clipped)>1:
        clipped=[z for z in get_parts(linemerge(clipped))if z.geom_type=="LineString"]
    for span in clipped:
        pts=list(span.coords)
        p,q=pts[0],pts[-1]
        chord=dist(p,q)
        if chord<.01:continue
        t=line.project(Point(p))
        s=line.project(Point(q))
        before=line.interpolate((t-1.45*PX)%line.length).coords[0]
        after=line.interpolate((s+1.45*PX)%line.length).coords[0]
        vec=unit(p,q)
        chip=Polygon(pts)if len(pts)>=3 else Polygon()
        print("flank",len(pts),tidy(chord/PX),tidy(span.length/chord),tidy(chip.area/PX**2),chip.is_valid,tidy(dot(unit(before,p),vec)),tidy(dot(vec,unit(q,after))))
    vv=list(a.exterior.simplify(.015).coords)[:-1]
    n=len(vv)
    for t,v in enumerate(vv):
        p,r=vv[t-1],vv[(t+1)%n]
        if Point(v).distance(b)>.35*PX:continue
        if dot(unit(v,p),unit(v,r))<.76:continue
        print("spike",tidy(dot(unit(v,p),unit(v,r))),tidy(Point(v).distance(b)),tidy(dist(p,v)/PX),tidy(dist(r,v)/PX),tidy(Point(v).distance(m)/PX))


def main():
    q=read(OUT/"queue.json")
    table=read(BOOK/"data/catalog.json")["characters"]
    for k,ids in read(OUT/"focus.json").items():
        summary(k,ids,q,table)


if __name__=="__main__":
    main()
