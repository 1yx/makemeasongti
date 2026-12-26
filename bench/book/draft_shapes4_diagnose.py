"""List geometry branch availability without any path or coordinate dump."""
from draft_shapes4 import BOOK,OUT,read
from draft_shapes_plates import load_source
from draft_shapes4_exchange import *
from draft_shapes4_geometry import covered_corner
from draft_shapes3_geometry import cutback


def overview(a,b):
    both=a.intersection(b)
    u=single(a.union(b))
    pts=get_coordinates(a.boundary.intersection(b.boundary))
    ends=[] if u is None else [tuple(p) for p in pts if Point(p).distance(u.exterior)<.01]
    measures={"disjoint":both.is_empty,"union-complex":u is None,
              "buried":both.area>5.*PX**2,"long":not both.is_empty and scope(both)>8.7*PX,
              "wide":len(ends)>1 and max(dist(s,t)for s,t in combinations(ends,2))>7.8*PX}
    flags=[k for k,v in measures.items()if v]
    if not both.is_empty:flags.append("end"+str(len(ends)))
    if list(direct_boundary(a,b)):flags.append("seam")
    return flags


def detail(i,j,forms,axes,names):
    a,b=forms[i],forms[j]
    result=[]
    if a.geom_type!="Polygon" or b.geom_type!="Polygon":
        return ["multi"]
    if list(covered_corner(a,b)):result.append("corner")
    if list(cutback(i,j,a,b,axes)):result.append("cut")
    if any(contiguous(p,b) for action,p in flank_patches(a)):result.append("aligned")
    if any(contiguous(p,b) for p,action in adjacent_flanks(a)):result.append("adjacent")
    if names[i]=="竖":
        rod=band_at(a,.5*(axes[i].bounds[2]+axes[i].bounds[0]))
        if not rod:return result+["no-stem"]
        x,X=rod
        y,Y=a.bounds[1],a.bounds[3]
        result.append("stem")
        if list(tripod(i,a,axes[i],forms,axes,names)):result.append("triple")
        for chip in polygons(box(x,y,X,Y).difference(a)):
            if chip.intersection(b).area<.005:continue
            flags={"open":chip.bounds[1]<y+.01 or chip.bounds[3]>Y-.01,
                   "size":not .5*PX**2<chip.area<.14*a.area or scope(chip)>17*PX,
                   "uncov":chip.difference(unary_union(forms)).area>.003,
                   "single":chip.difference(b).area<.005}
            result.append("+".join([z for z,v in flags.items()if v]or["solid"]))
    return result


if __name__=="__main__":
    queue=read(OUT/"queue.json")
    labels=read(BOOK/"data/catalog.json")["characters"]
    for k,pairs in read(OUT/"focus.json").items():
        row=queue[k]
        g=load_source(k,row)
        forms=[shape(parse(s))for s in g["strokes"]]
        axes=[LineString(m)for m in g["medians"]]
        names=[z[0]for z in labels[k]["sequence"]]
        for x,y in pairs:
            i,j=x-1,y-1
            a,b=forms[i],forms[j]
            print(k,str(x)+"/"+str(y),",".join(overview(a,b)),names[i],",".join(detail(i,j,forms,axes,names)),names[j],",".join(detail(j,i,forms,axes,names)))
