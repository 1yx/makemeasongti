"""Recover named external components even when a glyph is drawn out of order.

Input roles are shared external component witnesses, never target-specific
letter overrides. The candidate spelling is checked only after raw external
component identities and their geometric regions have been recovered.
"""
import re
import itertools
import numpy as np
from draft_shapes9 import (BOOK,OUT,TSV,KAGE,EXAMPLES,ARITY,standard,identifiers,read_examples,
                           read,write,sig,file_key)
from draft_shapes9_reference import bounds


def decomposition(key,db,parts,offset=0,trail=()):
    if key in trail:raise ValueError("循环引用")
    label=re.match(r"^u([a-f0-9]+)(?:-|@|$)",key)
    token=chr(int(label[1],16)) if label else ""
    span=[]
    pos=offset
    for op in db[key].split("$"):
        a=op.split(":")
        if a[0]=="99":
            nodes,pos=decomposition(a[7],db,parts,pos,(*trail,key))
            span.extend(nodes)
        elif a[0]!="0":
            pos+=1
            if span and span[-1]["name"]==key and span[-1]["key"]is None:
                span[-1]["last"]=pos
            else:
                span.append(dict(key=None,name=key,first=pos,last=pos))
    if token in parts:
        return [dict(key=token,name=key,first=offset+1,last=pos)],pos
    return span,pos


def gap_partition(op,labels,node,primitive,roles):
    """Split an unlabelled drawing at actual whitespace, without target numerals."""
    if op not in ("⿰","⿱")or len(labels)!=2:raise ValueError("不能唯一分区")
    axis=0 if op=="⿰"else 1
    sign=1 if axis==0 else -1
    a,b=node["first"],node["last"]
    choices=[]
    for j in range(a,b):
        if j-a+1<roles[labels[0]]["count"]or b-j<roles[labels[1]]["count"]:continue
        prev=[sign*p[axis]for t in primitive[a-1:j]for p in t[-1]]
        after=[sign*p[axis]for t in primitive[j:b]for p in t[-1]]
        gap=min(after)-max(prev)
        if gap>0:choices.append((gap,j))
    if not choices:raise ValueError("外部留白不足")
    gap,j=max(choices)
    return [dict(node,key=labels[0],last=j,gap=gap),dict(node,key=labels[1],first=j+1,gap=gap)]


def recover(seq,key,db,parts,primitive):
    zones,n=decomposition(key,db,parts)
    assert n==len(primitive)
    labels=[t for t in re.findall(r"\{\d+\}|.",seq)if t not in ARITY]
    if len(zones)==1 and not zones[0]["key"]:
        return gap_partition(seq[0],labels,zones[0],primitive,parts)
    missing=[z for z in zones if not z["key"]]
    existing={z["key"]for z in zones}
    unmatched=[t for t in labels if t not in existing and t in parts]
    for z in missing:
        if len(unmatched)==len(missing)==1:
            z["key"]=unmatched[0]
            z["assignment"]="IDS 唯一剩余的部件"
            continue
        if z["first"]==z["last"]:
            p=primitive[z["first"]-1][-1]
            dx,dy=p[-1][0]-p[0][0],p[-1][1]-p[0][1]
            if dx>0 and abs(dy)<.01*dx:
                matches=[t for t,v in parts.items() if v["code"]=="1"and v["count"]==1]
                if len(matches)==1:
                    z["key"]=matches[0]
                    z["assignment"]="独立向右横行的原段"
                    continue
        raise ValueError("原始外部残组需补证")
    return zones


def arrange(zones,roles,code):
    """Whole components may enclose independent units.

    Try all intact placements, then one interrupted enclosing component.
    Only a unique exact five-class alignment is represented as a reference.
    """
    tokens=[tuple((i,n)for n in range(roles[d["key"]]["count"]))for i,d in enumerate(zones)]
    def spells(order):
        return "".join(roles[zones[j]["key"]]["code"][i] for j,i in order)
    full=[tuple(itertools.chain(*q))for q in itertools.permutations(tokens)]
    candidates={seq for seq in full if spells(seq)==code}
    if not candidates:
        for i,part in enumerate(tokens):
            for j in range(1,len(part)):
                for q in itertools.permutations([*tokens[:i],*tokens[i+1:],part[:j],part[j:]]):
                    if q.index(part[:j])>=q.index(part[j:]):continue
                    sequence=tuple(itertools.chain(*q))
                    if spells(sequence)==code:candidates.add(sequence)
    if len(candidates)!=1:
        raise ValueError(f"完整外部部件不能唯一对位，候选数 {len(candidates)}")
    return list(next(iter(candidates)))


def collect():
    keys=read(OUT/"worklist.json")
    parts=read(OUT/"components.json")
    ids=identifiers()
    gf=standard()
    B=read(BOOK/"annex-b.json")
    C=read(BOOK/"annex-c.json")
    author=read(BOOK/"order-reference.json")
    codes=author["codes"]
    ann=C["rows"]
    values=read(KAGE/"segments.json")
    db=read(KAGE/"subset.json")["source"]
    wanted=set(keys)|{v["key"]for v in parts.values()}
    examples=read_examples(wanted)
    pages={}
    for f in (BOOK/"visible-standard").glob("*.json"):
        for k,v in read(f).items():
            if k in wanted:pages[k]=v
    hashes={}
    for k in sorted(wanted):
        rec=dict(key=k,codepoint=f"U+{ord(k):04X}",ids=ids.get(k),gf=gf.get(k),red=pages.get(k),
                  index=codes.get(k),annex_b=B["rows"].get(k),annex_c=ann.get(k),
                  kage=values["rows"].get(k),examples=examples.get(k,{}))
        f=OUT/f"external/{file_key(k)}.json"
        write(f,rec)
        hashes[k]=sig(f)
    for name,r in parts.items():
        k=r["key"]
        offset=r["first"]-1
        code=(gf.get(k)or ann[k])["code"]
        r.update(code=code[offset:offset+r["count"]],gf=k in gf,serial=gf.get(k,{}).get("id"),name="AnimCJK/ZhHans")
        s=examples[k][r["name"]]
        if len(s["medians"])!=len(code):raise ValueError("实样笔数不符 "+name)
    plan={}
    for k in keys:
        ref=ann[k]["code"]
        assert codes[k]==ref
        z=values["rows"][k]
        groups=recover(ids[k]["ids"],z["key"],db,parts,z["segments"])
        print(k,[(p["key"],p["first"],p["last"])for p in groups],flush=True)
        sequence=arrange(groups,parts,ref)
        spans=[dict(component=p["key"],group=p,donor=parts[p["key"]],count=parts[p["key"]]["count"])for p in groups]
        plan[k]=dict(ids=ids[k],code=ref,reference="composite",parts=spans,groups=groups,order=sequence)
        print(" ".join(str(i+1)+"."+str(j+1)for i,j in sequence),flush=True)
    inputs=[TSV,BOOK/"visible-standard.json",BOOK/"annex-b.json",BOOK/"annex-c.json",BOOK/"order-reference.json",
            KAGE/"IDS.TXT",KAGE/"segments.json",KAGE/"subset.json",OUT/"components.json",*EXAMPLES.values()]
    write(OUT/"sources.json",dict(hashes=hashes,files={str(p):sig(p)for p in inputs},
        kage_url=values["url"],kage_archive=values["archive"],gf_pdf=read(BOOK/"visible-standard.json")["pdf_sha256"],
        annex_b_pdf=B["pdf_sha256"],annex_c_pdf=C["pdf_sha256"],index_url=author["url"],index_version=author["blob"]))
    write(OUT/"routes.json",plan)
    print("external packets",len(hashes))


if __name__=="__main__":
    collect()
