"""Freeze and project independently labelled external exemplars.

env DRAFT_REFERENCE_DIR=order14 PYTHONPATH=. .venv/bin/python -B \
    bench/book/order_external_motion.py collect
env DRAFT_REFERENCE_DIR=order14 PYTHONPATH=. .venv/bin/python -B \
    bench/book/order_external_motion.py assemble

Input annotations index physical parts in public reference files only. They
never identify or reorder a Song stroke. All transforms are positive affine
maps between external part boxes. A raw alternative animation is retained,
including missing cells and cross-region differences. No comparison with a
candidate or verdict takes place in this module.
"""
from argparse import ArgumentParser
from base64 import b64encode,b64decode
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
import os
import zlib

import numpy as np

os.environ.setdefault("DRAFT_REFERENCE_DIR","order14")

from bench.book.print_motion import record as frames, observation
from draft_shapes9 import (BOOK, KAGE, OUT, TSV, EXAMPLES, external, file_key,
                           identifiers, kage_groups, read, read_examples, sig, standard, write)
from draft_shapes9_reference import (as_ink, bounds, centerline, high_red, chart, move, move_path,
                                     project, record, red_outline)

PRINTED = BOOK/"external/printed"
GF = Path("../../vendor/standards/gf-0023-2020.pdf")


def collect():
    targets = read(OUT/"worklist.json")
    needed = set(targets + read(OUT/"donors.json"))
    author = read(BOOK/"order-reference.json")
    annex = read(BOOK/"annex-c.json")
    order = standard()
    ids = identifiers()
    samples = read_examples(needed)
    ink = read(KAGE/"segments.json")
    subset = read(KAGE/"subset.json")
    if ink["archive"] != subset["archive"]:
        raise ValueError("外部绘图版本冲突")
    files = [TSV, BOOK/"visible-standard.json", BOOK/"annex-c.json", BOOK/"order-reference.json",
             KAGE/"IDS.TXT", KAGE/"segments.json", KAGE/"subset.json", *EXAMPLES.values()]
    highlights = {}
    for f in sorted((BOOK/"visible-standard").glob("*.json")):
        part = {k:v for k,v in read(f).items() if k in needed}
        if part:
            highlights.update(part)
            files.append(f)
    pdf = sig(GF)
    if pdf!=read(BOOK/"visible-standard.json")["pdf_sha256"]:
        raise ValueError("规范PDF版本变化")
    animations = read(PRINTED/"readings.json")["rows"]
    hashes = {}
    for k in sorted(needed):
        primitives = ink["rows"].get(k)
        groups = kage_groups(primitives["key"],subset["source"]) if primitives else []
        movie = None
        if k in targets and k in animations:
            f = PRINTED/f"u{ord(k):x}.gif"
            if sig(f)!=animations[k]["sha256"]:
                raise ValueError("分笔动画文件有变 "+k)
            actual = [observation(t) for t in frames(f)]
            if actual != animations[k]["strokes"]:
                raise ValueError("动画增量红墨与原始文件不一致 "+k)
            movie = dict(path=str(f),**animations[k])
            files.append(f)
        packet = dict(key=k,codepoint=f"U+{ord(k):04X}",ids=ids.get(k),gf=order.get(k),
                      red=highlights.get(k),index=author["codes"].get(k),annex_c=annex["rows"].get(k),
                      examples=samples[k],kage=primitives,groups=groups,animation=movie)
        path = OUT/f"external/{file_key(k)}.json"
        write(path,packet)
        hashes[k] = sig(path)
    write(OUT/"sources.json",dict(hashes=hashes, files={str(p):sig(p) for p in files},
          gf_pdf=pdf,kage_url=ink["url"],kage_archive=ink["archive"],annex_c_pdf=annex["pdf_sha256"],
          index_url=author["url"],index_version=author["blob"]))
    print("external packets",len(hashes),"official",len(highlights))


@lru_cache(None)
def highlights(char):
    f = OUT/f"gf-high/{file_key(char)}.json"
    src = external(char)
    proof = read(OUT/"sources.json")
    provenance = dict(pdf_sha256=proof["gf_pdf"],raw_sha256=proof["hashes"][char],dpi=1152,
                      sampler_sha256=sig(Path(__file__).with_name("draft_shapes9_reference.py")))
    if f.is_file():
        packet = read(f)
        if packet["provenance"]==provenance:
            payload = zlib.decompress(b64decode(packet["mask"]))
            if sha256(payload).hexdigest()!=packet["sha256"]:
                raise ValueError("规范高清红墨缓存不完整 "+char)
            return np.unpackbits(np.frombuffer(payload,np.uint8)).reshape(packet["shape"])
    cells = np.stack(high_red(src["red"]))
    payload = np.packbits(cells).tobytes()
    write(f,dict(provenance=provenance,shape=list(cells.shape),page=src["red"]["page"],
                 sha256=sha256(payload).hexdigest(),mask=b64encode(zlib.compress(payload,9)).decode()))
    return cells


def printed_trace(source,slot,mask,pts,guide):
    """Keep hooks when a drawing primitive ends at the bend.

    Endpoint candidates come from other public sources. A control may
    replace the initial guide only when it reduces the mean distance and
    decreases the largest remaining distance by more than a printed pixel.
    Units throughout this comparison are the raw 1152 dpi PDF pixels.
    """
    def trace(line):
        tf = project(bounds([line]),bounds([pts]))
        axis = centerline(mask,move(line,tf))
        sample = chart([axis],max(12,int(np.linalg.norm(np.diff(axis,axis=0),axis=1).sum())+1))[0]
        distances = np.linalg.norm(sample[None,:,:]-pts[:,None,:],axis=2).min(axis=1)
        return axis, [round(float(distances.max()),3),round(float(distances.mean()),3)]
    axis,initial = trace(guide)
    details = dict(source="KAGE",uncovered_px=initial,alternatives={})
    if source["gf"]["code"][slot-1]=="5":
        # The numeric class admits turns but cannot locate their terminals.
        for name in ("AnimCJK/ZhHans","MMH"):
            candidate = source["examples"].get(name)
            if not candidate or len(candidate["medians"])!=len(source["gf"]["code"]):
                continue
            try:
                other,loss = trace(candidate["medians"][slot-1])
            except ValueError:
                continue
            details["alternatives"][name] = dict(uncovered_px=loss,line=candidate["line"],
                                                  file=candidate["path"],sha256=candidate["sha256"])
            best = details["uncovered_px"]
            if loss[0]+1.<best[0] and loss[1]<best[1]:
                axis = other
                details.update(source=name,uncovered_px=loss,primitive_px=initial)
    return axis,details


def from_gf(source, selected, layout, support=None):
    cells = [highlights(source["key"])[i-1] for i in selected]
    ink = [as_ink(m) for m in cells]
    if support:
        basis = [as_ink(highlights(source["key"])[i-1]) for i in support[0]]
        tf = project(bounds(basis),bounds(support[1]))
    else:
        tf = project(bounds(ink),bounds(layout))
    strokes,axes,origins = [],[],[]
    for slot,mask,pts,guide in zip(selected,cells,ink,layout,strict=True):
        trace,origin = printed_trace(source,slot,mask,pts,guide)
        strokes.append(red_outline(mask,tf))
        axes.append(move(trace,tf))
        origins.append(origin)
    return strokes,axes,tf,origins


def from_sample(sample,selected,layout,fixed):
    lines = [sample["medians"][i-1] for i in selected]
    paths = [sample["strokes"][i-1] for i in selected]
    if fixed:
        return paths,lines,np.array([[1.,1.],[0.,0.]])
    tf = project(bounds(lines),bounds(layout))
    return [move_path(t,tf) for t in paths],[move(t,tf) for t in lines],tf


def build(label):
    k = label["char"]
    raw = external(k)
    code = raw["annex_c"]["code"]
    if code!=raw["index"]:
        raise ValueError("资料笔码不同 "+k)
    bank = raw["kage"]["segments"]
    seen = []
    axes,strokes,slots = [],[],[]
    for part in label["parts"]:
        src = external(part["donor"])
        name = part["source"]
        ids = part["slots"]
        part_axes = [[p for n in nums for p in bank[n-1][3]] for nums in part["layout"]]
        seen.extend(n for nums in part["layout"] for n in nums)
        if name=="GF 0023":
            example = None
            support = None
            if part.get("support"):
                # Re-use one frame when a continuous structure is interrupted
                # in writing order by another component occupying its interior.
                loc=part["support"]
                if not set(ids).issubset(loc["slots"]):
                    raise ValueError("参照框缺少主体笔画 "+k)
                support = loc["slots"],[bank[n-1][3] for n in loc["segments"]]
            paths,lines,tf,guides = from_gf(src,ids,part_axes,support)
        else:
            example = src["examples"][name]
            paths,lines,tf = from_sample(example,ids,part_axes,part.get("unaltered",False))
        if not np.isfinite(tf).all() or min(tf[0])<=0:
            raise ValueError("部件定位缺少可测宽高 "+k)
        strokes.extend(paths)
        axes.extend(lines)
        for j,(i,nums,stage) in enumerate(zip(ids,part["layout"],part["gif"],strict=True)):
            donor_code = (src["gf"] or {}).get("code") or src["index"]
            if donor_code and donor_code[i-1]!=code[len(slots)]:
                raise ValueError("独立字样与附录的笔类不符 "+k+" "+str(len(slots)+1))
            info = dict(map=tf.tolist(),composition=not part.get("unaltered",False),
                        kage_key=raw["kage"]["key"],kage_segments=nums,
                        external_part=part["role"],animation_slot=stage,
                        donor_digit=donor_code[i-1] if donor_code else None)
            if stage is not None:
                t = raw["animation"]["strokes"][stage-1]
                info.update(animation_sha256=raw["animation"]["sha256"],
                            animation_marks=t["marks"],animation_new_ink=t["points"],
                            animation_areas=t["areas"])
            if src["gf"]:
                info.update(page=src["red"]["page"], serial=src["gf"]["id"],
                            original_center=src["red"]["origins"][i-1])
            if not example:
                cache=OUT/f'gf-high/{file_key(src["key"])}.json'
                info.update(estimated_median=True,dpi=1152,red_pixels=int(highlights(src["key"])[i-1].sum()),
                            file=str(cache),sha256=sig(cache),guide=guides[j])
            slots.append(record(len(slots)+1,src["key"],i,name,example,info))
    excluded = label.get("duplicate",[])
    for ix,of in excluded:
        if bank[ix-1]!=bank[of-1]:
            raise ValueError("标注为重复的外部图元并非完全一致 "+k)
    if sorted(seen+[ix for ix,_ in excluded])!=list(range(1,len(bank)+1)):
        raise ValueError("外部图元遗漏或重复 "+k)
    if len(axes)!=len(code) or len(strokes)!=len(slots) or len(axes)!=len(slots):
        raise ValueError("整字轨迹数量不同 "+k)
    for t in axes:
        if len(t)<2 or not np.isfinite(t).all() or np.linalg.norm(np.diff(t,axis=0))==0:
            raise ValueError("整字轨迹缺少足够坐标 "+k)
    method = "external" if all(not r["composition"] for r in slots) else "composite"
    if len(label["parts"])==1 and all(
            s["method"]=="GF 0023" and s["char"]==k and s["slot"]==s["pen"] for s in slots):
        method = "official"
    name = f"reference/{file_key(k)}.json"
    origin = f"origin/{file_key(k)}.json"
    write(OUT/name,dict(char=k,strokes=strokes,medians=axes))
    write(OUT/origin,dict(char=k,method=method,ref_code=code,ids=raw["ids"],slots=slots,
          source_files_sha256=sig(OUT/"sources.json"),annex_c=raw["annex_c"],
          label=label,label_sha256=sig(OUT/f"labels/{file_key(k)}.json")))
    return dict(path=name,origin=origin,sha256=sig(OUT/name),origin_sha256=sig(OUT/origin),
                method=method,count=len(slots),code=code)


def assemble():
    index = {}
    if sig(GF)!=read(OUT/"sources.json")["gf_pdf"]:
        raise ValueError("规范高分辨率缓存与原PDF版本不同")
    for k in read(OUT/"worklist.json"):
        f = OUT/f"labels/{file_key(k)}.json"
        if not f.exists():
            continue
        label = read(f)
        if label["char"]!=k:
            raise ValueError("样本字头不同 "+k)
        index[k] = build(label)
    path=OUT/"index.json"
    write(path,index)
    print(len(index),sum(x["count"] for x in index.values()),sig(path))


if __name__=="__main__":
    p = ArgumentParser()
    p.add_argument("action",choices=("collect","assemble"))
    {"collect":collect,"assemble":assemble}[p.parse_args().action]()
