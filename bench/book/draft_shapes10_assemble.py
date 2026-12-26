"""Create external whole references from intact independently chosen components."""
from collections import Counter
import numpy as np
import cv2
from draft_shapes9 import OUT,sig,read,write,file_key,external
from draft_shapes9_reference import (high_red,red_outline,centerline,as_ink,bounds,project,move,move_path,record)
from draft_shapes9_assemble import fit_components


def orient(mask,guide):
    src=bounds([guide])
    dst=bounds([as_ink(mask)])
    # Preserve the source start and terminal orientation. Near-flat axes
    # remain near the center rather than being stretched to the stroke width.
    span=src[1]-src[0]
    factor=(dst[1]-dst[0])/np.maximum(span,1.)
    anchor=np.max(dst[1]-dst[0])/max(1.,np.max(span))
    factor=np.minimum(factor,anchor*1.8)
    # A horizontal rectangular stroke has no diagonal axis even when the
    # regular-script donor uses a right-falling dot in the same slot.
    span=dst[1]-dst[0]
    filled=mask.sum()/max(1.,float(np.prod(span+1)))
    if min(span)*4<max(span)and filled>.975:
        longer=int(np.argmax(span))
        a=dst.mean(axis=0)
        b=a.copy()
        a[longer],b[longer]=dst[:,longer]
        if guide[0][longer]>guide[-1][longer]:a,b=b,a
        return [a,b]
    near=move(guide,np.array([factor,dst.mean(axis=0)-factor*src.mean(axis=0)]))
    return centerline(mask,near)


def region(part,primitive):
    z=part["donor"]
    pk=external(z["key"])
    ref=pk["examples"][z["name"]]
    i=z["first"]-1
    j=i+z["count"]
    ms=ref["medians"][i:j]
    paths=ref["strokes"][i:j]
    mode="external"
    warning=None
    details=[]
    if z["gf"]:
        red=pk["red"]
        selected=dict(page=red["page"],origins=red["origins"][i:j],masks=red["masks"][i:j])
        masks=high_red(selected)
        try:
            axes=[orient(m,v)for m,v in zip(masks,ms,strict=True)]
            assert all(len(a)>=2 for a in axes)
            m=[as_ink(mask)for mask in masks]
            normal=project(bounds(m),np.array([[64.,-64.],[960.,832.]]))
            mapped=[move(a,normal)for a in axes]
            paths=[red_outline(a,normal)for a in masks]
            details=[dict(original_center=p,dpi=1152,estimated_median=True,red_pixels=int(a.sum()),
                          printed_map=normal.tolist())for a,p in zip(masks,selected["origins"])]
            mode="gf"
            ms=mapped
        except ValueError as e:
            warning=str(e)
    tf=project(bounds(ms),bounds(primitive))
    return dict(paths=paths,trajectory=ms,tf=tf,mode=mode,warning=warning,source=ref,details=details)


def assemble(k,route):
    src=external(k)
    prim=src["kage"]["segments"]
    ingredients=[]
    for part in route["parts"]:
        group=part["group"]
        zone=[s[-1]for s in prim[group["first"]-1:group["last"]]]
        ingredients.append((region(part,zone),zone))
    tfs=fit_components(ingredients,minimum_gap=12.)
    g=dict(char=k,strokes=[],medians=[])
    slots=[]
    for part,(raw,zone),tf in zip(route["parts"],ingredients,tfs,strict=True):
        z=part["donor"]
        group=part["group"]
        print(k,part["component"],z["key"],raw["mode"],raw["warning"]or "",flush=True)
        for i in range(part["count"]):
            g["strokes"].append(move_path(raw["paths"][i],tf))
            g["medians"].append(move(raw["trajectory"][i],tf))
            sample=dict(part=part["component"],group=group,composition=True,kage_key=src["kage"]["key"],
                map=tf.tolist(),position_basis="KAGE 外部整字中该部件的总框，未按原段编号分配笔号",
                basis=raw["mode"],warning=raw["warning"])
            if z["gf"]:
                sample.update(serial=z["serial"],page=external(z["key"])["red"]["page"])
            if raw["details"]:sample.update(raw["details"][i])
            slots.append(record(len(slots)+1,z["key"],z["first"]+i,z["name"],raw["source"],sample))
    return g,slots


def build():
    routes=read(OUT/"routes.json")
    result={}
    for k,r in routes.items():
        g,refs=assemble(k,r)
        assert len(g["strokes"])==len(g["medians"])==len(r["code"])==len(refs)
        name=f"reference/{file_key(k)}.json"
        basis=f"origin/{file_key(k)}.json"
        write(OUT/name,g)
        write(OUT/basis,dict(char=k,method=r["reference"],ref_code=r["code"],ids=r["ids"],slots=refs,
                            source_files_sha256=sig(OUT/"sources.json")))
        result[k]=dict(path=name,origin=basis,sha256=sig(OUT/name),origin_sha256=sig(OUT/basis),
                       method=r["reference"],count=len(refs),code=r["code"])
    write(OUT/"index.json",result)
    print("external index",sig(OUT/"index.json"))


if __name__=="__main__":
    build()
