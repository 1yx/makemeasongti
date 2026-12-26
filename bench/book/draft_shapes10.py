"""Choose independently attested *component roles*, without Song input.

Plan only for simple two-zone IDS or a top pair inside a three-level layout.
No character names or spelling sequences are embedded in the construction.
Grouping is inferred from the IDS tree and the enclosing drawing boxes.
"""
from pathlib import Path
from collections import defaultdict
import numpy as np
from draft_shapes9 import (OUT,BOOK,KAGE,TSV,EXAMPLES,ARITY,read,write,sig,file_key,
                           identifiers,read_examples,standard,kage_groups)
from draft_shapes9_reference import project,move,bounds,chart,red_ink,distance


def grouping(seq,drawing):
    op=seq[0]
    if op not in ARITY or len(seq)!=1+ARITY[op] or len(drawing)!=2:
        raise ValueError("外部整字分区需要更多部件证据")
    if len(seq)==3:return [seq[1],seq[2]]
    if drawing[-1]["key"]==seq[-1]:return [seq[1:-1],seq[-1]]
    if drawing[0]["key"]==seq[1]:return [seq[1],seq[2:]]
    raise ValueError("三部件字未能唯一分区")


def same_role(op,side,label,ids):
    if not ids:return False
    if ids[0]==op and not side and ids[1:].startswith(label):return True
    if ids[0]==op and side and ids.endswith(label):return True
    return False


def candidates(region,op,side,gf,ids,codes):
    part=region["component"]
    z=[]
    for k,s in gf.items():
        structure=ids.get(k,{}).get("ids")
        direct=k==part
        role=same_role(op,side,part,structure)
        if not role and not direct:continue
        width=len(region["code"])
        off=0 if direct or not side else len(s["code"])-width
        if off<0 or s["code"][off:off+width]!=region["code"]:continue
        z.append(dict(key=k,first=off+1,count=width,code=region["code"],context=role,
                      gf=True,serial=s["id"],structure=structure))
    if len(part)==1 and codes[part]==region["code"]and part not in gf:
        z.append(dict(key=part,first=1,count=len(region["code"]),code=region["code"],context=False,
                      gf=False,serial=None,structure=ids.get(part,{}).get("ids")))
    return z


def propose(k,ids,codes,gf,ann,segments,source):
    code=ann[k]["code"]
    assert code==codes[k]
    root=ids[k]["ids"]
    prim=segments[k]
    fields=kage_groups(prim["key"],source)
    assert fields[-1]["last"]==len(prim["segments"])
    parts=grouping(root,fields)
    offset=0
    regions=[]
    for side,(letters,z)in enumerate(zip(parts,fields,strict=True)):
        n=sum(len(codes[a])for a in letters)
        part=dict(component=letters,first=offset+1,count=n,code=code[offset:offset+n],group=z)
        part["examples"]=candidates(part,root[0],side,gf,ids,codes)
        if not part["examples"]:raise ValueError("部件缺少匹配的外部字形资料 "+letters)
        regions.append(part)
        offset+=n
    if offset!=len(code):raise ValueError("独立部件笔数与整字不符")
    return dict(ids=ids[k],code=code,reference="composite",parts=regions,groups=fields)


def get_role(candidate,packet,segments):
    title="AnimCJK/ZhHans"
    sample=packet["examples"].get(title)
    code=(packet["gf"]or{}).get("code")or packet["index"]
    if not sample or len(sample["medians"])!=len(code):return None
    i=candidate["first"]-1
    j=i+candidate["count"]
    if candidate["gf"]:
        ink=packet["red"]
        if not ink or len(ink["masks"])!=len(code):return None
        cells=list(map(red_ink,ink["masks"][i:j]))
    else:
        cells=sample["medians"][i:j]
    transform=project(bounds(cells),bounds(segments))
    occupancy=np.concatenate([move(a,transform)for a in cells],axis=0)
    guides=chart(segments,12).reshape(-1,2)
    return dict(**candidate,name=title,external_overlap_distance=round(distance(occupancy,guides),4))


def collect():
    roster=read(OUT/"worklist.json")
    gf=standard()
    ids=identifiers()
    B=read(BOOK/"annex-b.json")
    C=read(BOOK/"annex-c.json")
    author=read(BOOK/"order-reference.json")
    codes=author["codes"]
    ann=C["rows"]
    values=read(KAGE/"segments.json")
    source=read(KAGE/"subset.json")["source"]
    plan={k:propose(k,ids,codes,gf,ann,values["rows"],source)for k in roster}
    wanted=set(roster)
    for row in plan.values():
        for f in row["parts"]:
            wanted.update(f["component"])
            wanted.update(z["key"]for z in f["examples"])
    examples=read_examples(wanted)
    pages={}
    for f in (BOOK/"visible-standard").glob("*.json"):
        for k,v in read(f).items():
            if k in wanted:pages[k]=v
    packets={}
    hashes={}
    for k in sorted(wanted):
        rec=dict(key=k,codepoint=f"U+{ord(k):04X}",ids=ids.get(k),gf=gf.get(k),red=pages.get(k),
                  index=codes.get(k),annex_b=B["rows"].get(k),annex_c=ann.get(k),
                  kage=values["rows"].get(k),examples=examples.get(k,{}))
        packet=OUT/f"external/{file_key(k)}.json"
        write(packet,rec)
        hashes[k]=sig(packet)
        packets[k]=rec
    for k,p in plan.items():
        seg=values["rows"][k]["segments"]
        for f in p["parts"]:
            g=f["group"]
            group=[s[-1]for s in seg[g["first"]-1:g["last"]]]
            source=[get_role(candidate,packets[candidate["key"]],group)for candidate in f["examples"]]
            viable=sorted([s for s in source if s],key=lambda a:(not a["context"],a["external_overlap_distance"],a["serial"]or 0))
            if not viable:raise ValueError("没有成套的部件实样 "+f["component"])
            f["eligible"]=viable
            f["donor"]=viable[0]
        print(k,p["ids"]["ids"],[(z["component"],z["donor"]["key"],z["donor"]["first"],z["donor"]["count"],len(z["eligible"]))for z in p["parts"]])
    inputs=[TSV,BOOK/"visible-standard.json",BOOK/"annex-b.json",BOOK/"annex-c.json",BOOK/"order-reference.json",
            KAGE/"IDS.TXT",KAGE/"segments.json",KAGE/"subset.json",*EXAMPLES.values()]
    write(OUT/"sources.json",dict(hashes=hashes,files={str(p):sig(p)for p in inputs},
        kage_url=values["url"],kage_archive=values["archive"],gf_pdf=read(BOOK/"visible-standard.json")["pdf_sha256"],
        annex_b_pdf=B["pdf_sha256"],annex_c_pdf=C["pdf_sha256"],index_url=author["url"],index_version=author["blob"]))
    write(OUT/"routes.json",plan)
    print("external packets",len(hashes))


if __name__=="__main__":
    collect()
