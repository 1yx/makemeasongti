"""Assemble external component references and freeze them before comparison."""
from collections import defaultdict
import numpy as np
from draft_shapes9 import OUT,read,write,sig,file_key,external
from draft_shapes9_reference import assign,bounds,project,move,move_path,red_ink,chart,distance,whole,official,record


def placement(route):
    # Require explicit identities on all but at most one contiguous group.
    # A residual group is allowed only when the other names agree with IDS.
    items=route["parts"]
    spans=route["groups"]
    if len(spans)!=len(items)or sum(not v["key"]for v in spans)>1:raise ValueError("外部部件框无唯一对应")
    if not all(s["key"]in (None,d["key"])for s,d in zip(spans,items)):raise ValueError("外部部件顺序不同")
    return zip(items,spans)


def witnesses(part,target):
    role=part["key"]
    for example in part["examples"]:
        k=example["key"]
        z=external(k)
        n=example["count"]
        slot=example["first"]-1
        if not z["red"]or len(z["red"]["masks"])!=len(z["gf"]["code"]):continue
        if z["gf"]["code"][slot:slot+n]!=part["code"]:continue
        red=list(map(red_ink,z["red"]["masks"][slot:slot+n]))
        if len(red)!=n:continue
        pairs=assign(part["code"],red,target)
        indices,paths=zip(*pairs)
        occupancy=chart(paths,21)
        tf=project(bounds(red),bounds(paths))
        mask_cost=np.mean([distance(np.array(move(m,tf)),a) for m,a in zip(red,occupancy)])
        for title in ("AnimCJK/ZhHans","MMH"):
            ref=z["examples"].get(title)
            if not ref or len(ref["medians"])!=len(z["gf"]["code"]):continue
            ms=ref["medians"][slot:slot+n]
            paths=ref["strokes"][slot:slot+n]
            tf=project(bounds(ms),bounds(target))
            mapped=[move(m,tf)for m in ms]
            # Match motion to an independent external drawing, never to a Song axis.
            movement=np.mean(np.linalg.norm(chart(mapped,21)-occupancy,axis=2))
            yield dict(k=k,name=title,source=ref,offset=slot,tf=tf,paths=paths,mapped=mapped,
                       comparison=[float(mask_cost),float(movement)],indices=indices,
                       serial=z["gf"]["id"],page=z["red"]["page"],role=role)


def fit_components(items,*,minimum_gap=0.):
    """Preserve whitespace between disjoint IDS components.

    Use only intact external components and a small family of affine maps.
    The model is never fitted to outlines or coordinates from the Song work.
    """
    from itertools import product
    from shapely.ops import unary_union
    from shapely.geometry import LineString
    from shapely.affinity import affine_transform
    from engine.outlines import shape,parse
    options=[]
    primitive=[]
    for d in items:
        donor,spans=d
        body=unary_union([shape(parse(p))for p in donor["paths"]])
        center=bounds(spans).mean(axis=0)
        primitive.append(unary_union([LineString(m)for m in spans]))
        variants=[]
        scalars=[1.,.96,.92,.88,.84]
        if minimum_gap and len(options)>0:scalars.extend([.80,.76,.72])
        for sx,sy in product(scalars,repeat=2):
            scale=np.array([sx,sy])
            a,b=donor["tf"]
            tf=np.stack([a*scale,b*scale+center*(1-scale)])
            offsets=[(0.,0.)]
            if minimum_gap and len(options)>0:
                offsets.extend([(x,y)for x in (0.,12.,24.,36.)for y in (-12.,0.,12.,24.)if x or y])
            for offset in offsets:
                mapped=tf.copy()
                mapped[1]+=np.array(offset)
                ink=affine_transform(body,[mapped[0][0],0,0,mapped[0][1],*mapped[1]])
                if minimum_gap:
                    x,y,u,v=ink.bounds
                    if x<0 or y< -128 or u>1024 or v>896:continue
                cost=(1-sx)**2+(1-sy)**2+sum((x/540.)**2 for x in offset)
                variants.append((cost,mapped,ink))
        options.append(variants)
    pairs={(i,j):max(minimum_gap,min(8.,max(0.,(primitive[i].distance(primitive[j])-15.)*.25)))
           for i in range(len(items))for j in range(i)}
    best=float("inf")
    chosen=None
    for layout in product(*options):
        cost=sum(z[0]for z in layout)
        if cost>=best:continue
        if any(gap and layout[i][2].distance(layout[j][2])<gap for (i,j),gap in pairs.items()):continue
        best=cost
        chosen=layout
    if chosen is None:raise ValueError("独立部件留白无法保留")
    return [x[1]for x in chosen]


def compose(k,route):
    ext=external(k)
    segments=ext["kage"]["segments"]
    refs=[]
    g=dict(char=k,strokes=[],medians=[])
    donors=[]
    pending=[]
    for part,group in placement(route):
        subset=segments[group["first"]-1:group["last"]]
        proposals=sorted(witnesses(part,[x[-1]for x in subset]),key=lambda r:(sum(r["comparison"]),r["serial"]))
        if not proposals:raise ValueError("外部部件样本不足")
        best=proposals[0]
        donors.append(dict(part=part["key"],groups=group,candidates=[dict(key=p["k"],name=p["name"],
              metrics=[round(x,4)for x in p["comparison"]])for p in proposals]))
        pending.append((part,group,best,[x[-1]for x in subset]))
    transforms=fit_components([(z[2],z[3])for z in pending])
    for (part,group,best,segments),tf in zip(pending,transforms,strict=True):
        best["tf"]=tf
        off=best["offset"]
        best["mapped"]=[move(m,tf)for m in best["source"]["medians"][off:off+len(best["paths"])]]
        for a,(p,m,indices)in enumerate(zip(best["paths"],best["mapped"],best["indices"],strict=True),1):
            g["strokes"].append(move_path(p,best["tf"]))
            g["medians"].append(m)
            z=dict(part=part["key"],serial=best["serial"],page=best["page"],kage_key=ext["kage"]["key"],
                  kage_segments=[group["first"]+i for i in indices],map=best["tf"].tolist(),
                  composition=True,group=group)
            refs.append(record(len(refs)+1,best["k"],best["offset"]+a,best["name"],best["source"],z))
    write(OUT/f"construction/{file_key(k)}.json",donors)
    return g,refs


def build():
    routes=read(OUT/"routes.json")
    result={}
    for k,route in routes.items():
        method=route["reference"]
        fn={"official":official,"external":whole,"canonical":whole,"composite":compose}[method]
        g,refs=fn(k,route)
        assert len(g["strokes"])==len(g["medians"])==len(route["code"])==len(refs)
        assert [t["pen"]for t in refs]==list(range(1,len(refs)+1))
        name=f"reference/{file_key(k)}.json"
        basis=f"origin/{file_key(k)}.json"
        write(OUT/name,g)
        write(OUT/basis,dict(char=k,method=method,ref_code=route["code"],ids=route["ids"],slots=refs,
                            source_files_sha256=sig(OUT/"sources.json")))
        result[k]=dict(path=name,origin=basis,sha256=sig(OUT/name),origin_sha256=sig(OUT/basis),
                       method=method,count=len(refs),code=route["code"])
        print(k,method,len(refs),[(r["char"],r["slot"],r.get("kage_segments"))for r in refs],flush=True)
    write(OUT/"index.json",result)
    print("external index",sig(OUT/"index.json"))


if __name__=="__main__":
    build()
