"""Assemble nested external components with the order fixed by the references."""
from itertools import product
from math import hypot
from shapely import affinity
from shapely.ops import unary_union
from shapely.geometry import LineString
import numpy as np
from engine.outlines import shape,parse
from draft_shapes9 import OUT,read,write,sig,file_key,external
from draft_shapes9_reference import (bounds,move,move_path,red_ink,assign,record)
from draft_shapes10_assemble import region


def synthetic(role,zone):
    """An external primitive may lack outline ink. Preserve the real motion
    and label the graphic as a schematic band, not as a sampled outline."""
    donor=role["donor"]
    row=external(donor["key"])
    off=donor["first"]-1
    m=list(map(red_ink,row["red"]["masks"][off:off+role["count"]]))
    if len(zone)==len(m)==1:
        pairs=[((0,),zone[0])]
    else:
        pairs=assign(donor["code"],m,zone)
    paths=[]
    medians=[]
    details=[]
    for which,p in pairs:
        chunks=[]
        for a,b in zip(p,p[1:]):
            dx,dy=abs(b[0]-a[0]),abs(b[1]-a[1])
            if not dx+dy:continue
            width=12+14*dy/(dx+dy)
            chunks.append(LineString([a,b]).buffer(width,cap_style=1,quad_segs=4))
        form=unary_union(chunks)
        assert form.geom_type=="Polygon"
        path="M"+" L".join(f"{x:.3f} {y:.3f}"for x,y in form.exterior.coords)+"Z"
        paths.append(path)
        medians.append(p)
        details.append(dict(kage_segments=[role["group"]["first"]+u for u in which],schematic_ink=True))
    return dict(mode="primitive",paths=paths,trajectory=medians,tf=np.array([[1.,1.],[0.,0.]]),
        source=row["examples"][donor["name"]],details=details,warning="原段提供笔位，显示轮廓仅示意笔宽")


def position_interrupted(part,raw,zone):
    """A standalone outer shape often has no free space for an inner one.
    Place each intact official stroke on its own external primitive footprint.
    The native educational order is maintained throughout.
    """
    d=part["donor"]
    base=external(d["key"])
    i=d["first"]-1
    layers=list(map(red_ink,base["red"]["masks"][i:i+d["count"]]))
    pairs=assign(d["code"],layers,zone)
    shapes=[]
    medians=[]
    for j,(ids,p)in enumerate(pairs):
        m=raw["trajectory"][j]
        src=bounds([m])
        dst=bounds([p])
        v=src[1]-src[0]
        u=dst[1]-dst[0]
        scale=u/np.maximum(v,1.)
        # Keep the thickness across a nearly axial line.
        scale=np.where(u<.12*max(u),.72,scale)
        scale=np.maximum(.28,np.minimum(1.65,scale))
        ref=dst.mean(axis=0)
        anchor=src.mean(axis=0)
        for dimension in [0,1]:
            if u[dimension]<.12*max(u):
                anchor[dimension]=np.median(np.asarray(m)[:,dimension])
        tf=np.array([scale,ref-scale*anchor])
        shapes.append(move_path(raw["paths"][j],tf))
        medians.append(move(m,tf))
        raw["details"][j].update(kage_segments=[a+part["group"]["first"]for a in ids],
              inserted_part=True,placement=tf.tolist())
    return dict(raw,trajectory=medians,paths=shapes,tf=np.array([[1.,1.],[0.,0.]]))


def options(a,zone):
    center=bounds(zone).mean(axis=0)
    shape0=unary_union([shape(parse(p))for p in a["paths"]])
    scales=(1.,)if a["mode"]=="primitive"else (1.,.96,.92,.88,.84,.8,.76)
    shift=[(0.,0.)]
    if len(scales)>1:shift+=[(12.,0.),(-12.,0.),(0.,12.),(0.,-12.),(-22.,0.),(22.,0.)]
    choices=[]
    for sx,sy in product(scales,repeat=2):
        factor=np.array([sx,sy])
        orig,delta=a["tf"]
        for shiftxy in shift:
            tf=np.array([orig*factor,factor*delta+center*(1-factor)+shiftxy])
            price=float(((factor-1)**2).sum())+sum((u/480)**2 for u in shiftxy)
            choices.append((price,len(choices),tf))
    for price,_,tf in sorted(choices):
        p=affinity.affine_transform(shape0,[tf[0][0],0,0,tf[0][1],*tf[1]])
        l,b,r,t=p.bounds
        if l>=0 and b>=-128 and r<=1024 and t<=896:
            yield price,tf,p


def layout(parts):
    """Preserve crossings of the source primitives and the adjoining whitespace."""
    skeleton=[unary_union([LineString(m)for m in zone]) for v,zone in parts]
    gaps={(i,j):s.distance(skeleton[j])for i,s in enumerate(skeleton)for j in range(i)}
    free={a for a,d in gaps.items()if d>14}
    best=[float("inf"),None]
    choices=[list(options(v,zone))for v,zone in parts]
    seen={}
    def viable(i,j,u,v):
        if (i,j)not in free:return True
        key=(i,j,id(u),id(v))
        if key not in seen:
            seen[key]=u.distance(v)>=min(10.,gaps[i,j]*.3)
        return seen[key]
    def descend(start,price,placed,transforms):
        if price>=best[0]:return
        if start==len(choices):
            best[:]=[price,list(transforms)]
            return
        for penalty,tf,ink in choices[start]:
            if price+penalty>=best[0]:break
            if any(not viable(start,j,ink,o)for j,o in enumerate(placed)):
                continue
            descend(start+1,price+penalty,[*placed,ink],[*transforms,tf])
    descend(0,0.,[],[])
    if best[1]is None:raise ValueError("外部版部件边界冲突")
    return best[1]


def drawing(k,r):
    pk=external(k)
    primitives=pk["kage"]["segments"]
    data=[]
    for pid,part in enumerate(r["parts"]):
        box=part["group"]
        zone=[s[-1]for s in primitives[box["first"]-1:box["last"]]]
        item=synthetic(part,zone)if part["donor"].get("native_primitive")else region(part,zone)
        appearances=[j for j,(i,_)in enumerate(r["order"])if i==pid]
        if appearances[-1]+1-appearances[0]!=len(appearances):
            item=position_interrupted(part,item,zone)
        data.append((item,zone))
    tfs=layout(data)
    g=dict(char=k,strokes=[],medians=[])
    slots=[]
    for part_id,number in r["order"]:
        part=r["parts"][part_id]
        z=part["donor"]
        tf=tfs[part_id]
        raw,zone=data[part_id]
        g["strokes"].append(move_path(raw["paths"][number],tf))
        g["medians"].append(move(raw["trajectory"][number],tf))
        sample=dict(part=part["component"],group=part["group"],composition=True,kage_key=pk["kage"]["key"],
            map=tf.tolist(),position_basis=z["basis"],basis=raw["mode"],warning=raw["warning"])
        if z["gf"]:sample.update(serial=z["serial"],page=external(z["key"])["red"]["page"])
        if raw["details"]:sample.update(raw["details"][number])
        slots.append(record(len(slots)+1,z["key"],z["first"]+number,z["name"],raw["source"],sample))
    return g,slots


def build():
    plan=read(OUT/"routes.json")
    latest={}
    for k,r in plan.items():
        g,records=drawing(k,r)
        assert len(g["strokes"])==len(g["medians"])==len(r["code"])==len(records)
        path=f"reference/{file_key(k)}.json"
        basis=f"origin/{file_key(k)}.json"
        write(OUT/path,g)
        write(OUT/basis,dict(char=k,method=r["reference"],ref_code=r["code"],ids=r["ids"],slots=records,
                            source_files_sha256=sig(OUT/"sources.json")))
        latest[k]=dict(path=path,origin=basis,sha256=sig(OUT/path),origin_sha256=sig(OUT/basis),
                       method=r["reference"],count=len(records),code=r["code"])
        print(k,len(records),[(x["pen"],x.get("kage_segments"))for x in records if x.get("schematic_ink")],flush=True)
    write(OUT/"index.json",latest)
    print("external index",sig(OUT/"index.json"))


if __name__=="__main__":
    build()
