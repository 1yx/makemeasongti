"""Report only the types of neighboring runs in an optional local pilot."""
from draft_shapes5 import BOOK,OUT,read
from draft_shapes_plates import load_source
from draft_shapes5_geometry import *
from draft_ownership_geometry import shape, parse


def inspect_side(a,b,axis,vertical):
    w=int(vertical)
    mid=.5*(axis.bounds[1-w]+axis.bounds[3-w])
    for v,p,q in edges(a,vertical):
        if q-p<2*PX or not .3*PX<abs(mid-v)<5.6*PX:continue
        cut=box(v,-240,v+(1 if v>mid else -1)*175,1400) if vertical else box(-240,v,1400,v+(1 if v>mid else -1)*175)
        bits=list(polygons(a.intersection(cut)))
        for part in bits:
            flags={"far":part.distance(b)>.12,"outside":part.bounds[w+2]>a.bounds[w+2]-.02*PX,
                   "large":part.area>.13*a.area,"deep":scope(part)>15.*PX,"short":q-p<3.8*PX,
                   "thin":part.area<=.007*PX**2,"noncontact":not contiguous(part,b),
                   "complex":single(b.union(part))is None or single(a.difference(part))is None}
            print("side","left/down"if v<mid else "right/up",",".join(k for k,d in flags.items()if d)or "possible")
            if not flags["noncontact"]:
                for tag,z in (("donor",a.difference(part)),("target",b.union(part)),("both",a.union(b)),("part",part)):
                    h=[round(g.area/PX**2,4)for g in polygons(z)]
                    r=[round(Polygon(r).area/PX**2,4) for g in polygons(z) for r in g.interiors]
                    print(tag,z.geom_type,len(h),"bits",sorted(h)[:-1],"holes",r,"valid",z.is_valid)
    if vertical:
        cap=a.intersection(b)
        print("duplicate",round(cap.area/PX**2,4),[round(scope(p)/PX,2) for p in polygons(cap)])
        print("ledge",
           "big"if cap.area>2.8*PX**2 else ("small"if cap.area<.002*PX**2 else "ok"),
           "low"if not cap.is_empty and cap.bounds[1]<a.bounds[3]-10*PX else "",
           "length"if any(scope(z)>=3.3*PX for z in polygons(cap))else "",
           "complex"if single(a.difference(b))is None else "",
           "axis"if axis.difference(a.difference(b)).length>.008 else "")


if __name__=="__main__":
    q=read(OUT/"queue.json")
    table=read(BOOK/"data/catalog.json")["characters"]
    for k,pairs in read(OUT/"focus.json").items():
        g=load_source(k,q[k])
        forms=[shape(parse(s))for s in g["strokes"]]
        axes=[LineString(m)for m in g["medians"]]
        names=[z[0] for z in table[k]["sequence"]]
        for i,j in pairs:
            print(k,i,j,names[i-1],names[j-1])
            inspect_side(forms[i-1],forms[j-1],axes[i-1],names[i-1]!="横")
