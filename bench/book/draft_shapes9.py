"""Freeze external sources before loading any project glyph.

Run in the project root. This module deliberately reads a closed set of raw
public data packets and the list of requested Unicode points. Generated Song
paths, acceptance code, review history and final measurements are excluded.
"""
from base64 import b64decode
from collections import defaultdict
from hashlib import sha256
from pathlib import Path
import json
import os
import re
import unicodedata
import zlib
import numpy as np
from bench.book.artifacts import file_key


BOOK=Path("build/book_11062")
def output_dir():
    folder=Path(os.environ.get("DRAFT_REFERENCE_DIR","shapes9"))
    if folder.is_absolute() or len(folder.parts)>2 or not folder.parts:
        raise ValueError("参考目录无效")
    if not re.fullmatch(r"(?:shapes|order)\d+",folder.parts[0])or any(
            not re.fullmatch(r"[a-z][a-z0-9_-]*",p)for p in folder.parts[1:]):
        raise ValueError("请指定外部复核目录")
    destination=(BOOK/folder).resolve()
    if not destination.is_relative_to(BOOK.resolve())or "repairs"in destination.parts:
        raise ValueError("参考目录范围外")
    return destination


OUT=output_dir()
TSV=Path("../../vendor/gsc/汉字笔顺表_通用规范汉字8105.tsv")
KAGE=BOOK/"external/kage"
EXAMPLES={"AnimCJK/ZhHans":BOOK/"external/graphicsZhHans.txt","MMH":BOOK/"vendor/makemeahanzi/graphics.txt",
          "AnimCJK/ZhHant":BOOK/"external/graphicsZhHant.txt","AnimCJK/Ja":BOOK/"external/graphicsJa.txt",
          "AnimCJK/Ko":BOOK/"external/graphicsKo.txt"}
ARITY={k:2 for k in "⿰⿱⿴⿵⿶⿷⿸⿹⿺⿻"}
ARITY.update({k:3 for k in "⿲⿳"})


def read(p):
    return json.loads(p.read_bytes())


def write(p,doc):
    p.parent.mkdir(exist_ok=True,parents=True)
    temp=p.with_suffix(".writing")
    temp.write_text(json.dumps(doc,ensure_ascii=False,separators=(",",":"),allow_nan=False)+"\n")
    temp.replace(p)


def sig(p):
    return sha256(p.read_bytes()).hexdigest()


def standard():
    entries={}
    for line in TSV.read_text(encoding="utf-8-sig").splitlines()[1:]:
        if not line.strip():continue
        grade,num,total,k,cp,n,code,_=line.split("\t")
        assert ord(k)==int(cp[2:],16)and int(n)==len(code)
        entries[k]=dict(tier=grade,id=int(total),code=code)
    return entries


def identifiers():
    out={}
    for i,line in enumerate((KAGE/"IDS.TXT").read_text().splitlines(),1):
        if not line.startswith("U+"):continue
        _,k,*ids=line.split("\t")
        valid=[s for s in ids if "$(G" in s or re.search(r"\$\([A-Z]*G",s)]
        if not valid:continue
        seq=valid[0].split("$")[0].lstrip("^")
        out[k]=dict(ids=seq,line=i,raw=line)
    return out


def leaves(ids):
    out=[]
    def visit(i,parents):
        token=ids[i]
        n=ARITY.get(token)
        if not n:
            out.append(dict(key=token,roles=parents))
            return i+1
        i+=1
        for j in range(n):
            i=visit(i,[*parents,[token,j]])
        return i
    if visit(0,[])!=len(ids):raise ValueError(ids)
    return out


def read_examples(needed):
    rows=defaultdict(dict)
    for name,p in EXAMPLES.items():
        with p.open("rb")as f:
            for i,line in enumerate(f,1):
                row=json.loads(line)
                k=row["character"]
                if k not in needed or not row.get("medians"):continue
                assert len(row["medians"])==len(row["strokes"])
                rows[k][name]=dict(path=str(p),line=i,sha256=sha256(line.strip()).hexdigest(),
                                   strokes=row["strokes"],medians=row["medians"])
    return rows


def family(slot,ids,gf,codes):
    """Find external displays of a leaf in the same compositional position.

    An IDS search supplies donor candidates. A short prefix/suffix check
    validates the span after the component has been identified by the IDS.
    It is never used to identify the glyph being drawn.
    """
    part=slot["key"]
    code=codes.get(part)
    hits=[]
    if not code:return hits
    for op,side in reversed(slot["roles"]):
        if op not in ("⿰","⿱","⿸"):continue
        for k,z in gf.items():
            seq=ids.get(k,{}).get("ids","")
            if len(seq)!=3 or seq[0]!=op or seq[1+side]!=part:continue
            if side and not z["code"].endswith(code):continue
            if not side and not z["code"].startswith(code):continue
            start=1 if not side else len(z["code"])-len(code)+1
            hits.append(dict(key=k,ids=seq,first=start,count=len(code),serial=z["id"]))
        # An inner leaf can also inherit the enclosing left/right position.
        # Keep both, then compare only their independent printed evidence.
    if part in gf:hits.append(dict(key=part,ids=part,first=1,count=len(code),serial=gf[part]["id"]))
    return hits


def kage_groups(name,subset):
    """Return top-level drawing groups as ordinal ranges, not pen order."""
    cache={}
    def count(key):
        if key not in cache:
            n=0
            for s in subset[key].split("$"):
                a=s.split(":")
                n+=count(a[7])if a[0]=="99"else int(a[0]!="0")
            cache[key]=n
        return cache[key]
    groups=[]
    start=1
    for code in subset[name].split("$"):
        a=code.split(":")
        key=a[7]if a[0]=="99"else None
        n=count(key)if key else int(a[0]!="0")
        if not key and groups and not groups[-1]["name"]:
            groups[-1]["last"]+=n
        elif n:
            cp=re.match(r"^u([a-f0-9]+)(?:-|@|$)",key or "")
            groups.append(dict(name=key,first=start,last=start+n-1,
                           key=chr(int(cp[1],16))if cp else None))
        start+=n
    return groups


def route(key,gf,ann,codes,ids,ex):
    canonical=unicodedata.normalize("NFD",key)
    if len(canonical)!=1:canonical=key
    ref=gf.get(key)or ann.get(key)
    assert ref and ref["code"]==codes[key]
    code=ref["code"]
    compatible=key!=canonical and canonical in ann and canonical in codes and ann[canonical]["code"]==code==codes[canonical]
    idx=canonical if compatible else key
    matches=[name for name,s in ex[idx].items()if len(s["medians"])==len(code)]
    if key in gf:kind="official"
    elif compatible and matches:kind="canonical"
    elif matches:kind="external"
    else:kind="composite"
    info=dict(code=code,reference=kind,source_key=idx,available=matches,ids=ids[idx])
    if kind=="composite":
        parts=leaves(ids[key]["ids"])
        for d in parts:
            d["code"]=codes[d["key"]]
            d["examples"]=family(d,ids,gf,codes)
        assert "".join(v["code"]for v in parts)==code
        info["parts"]=parts
    return info


def collect():
    keys=read(OUT/"worklist.json")
    assert len(keys)==len({file_key(k)for k in keys})
    ids=identifiers()
    gf=standard()
    B=read(BOOK/"annex-b.json")
    C=read(BOOK/"annex-c.json")
    author=read(BOOK/"order-reference.json")
    codes=author["codes"]
    ann=C["rows"]
    bases={unicodedata.normalize("NFD",k)for k in keys}|set(keys)
    core=read_examples(bases)
    plan={k:route(k,gf,ann,codes,ids,core)for k in keys}
    needed=set(bases)
    for k,p in plan.items():
        for d in p.get("parts",[]):
            needed.add(d["key"])
            needed.update(e["key"]for e in d["examples"])
        for leaf in leaves(p["ids"]["ids"]):needed.add(leaf["key"])
    samples=read_examples(needed-bases)
    samples.update(core)
    values=read(KAGE/"segments.json")
    source=read(KAGE/"subset.json")
    for k,p in plan.items():
        row=values["rows"][k]
        p["groups"]=kage_groups(row["key"],source["source"])
        assert p["groups"][-1]["last"]==len(row["segments"])
        print(f"{ord(k):x}",file_key(k),p["reference"],p["code"],p["ids"]["ids"],p["available"],
              [(d["key"],len(d["examples"]))for d in p.get("parts",[])])
    page={}
    for f in sorted((BOOK/"visible-standard").glob("*.json")):
        for k,z in read(f).items():
            if k in needed:page[k]=z
    hashes={}
    for k in sorted(needed):
        rec=dict(key=k,codepoint=f"U+{ord(k):04X}",ids=ids.get(k),gf=gf.get(k),red=page.get(k),
                 index=codes.get(k),annex_b=B["rows"].get(k),annex_c=ann.get(k),
                 kage=values["rows"].get(k),examples=samples.get(k,{}))
        f=OUT/f"external/{file_key(k)}.json"
        write(f,rec)
        hashes[k]=sig(f)
    inputs=[TSV,BOOK/"visible-standard.json",BOOK/"annex-b.json",BOOK/"annex-c.json",BOOK/"order-reference.json",
            KAGE/"IDS.TXT",KAGE/"segments.json",KAGE/"subset.json",*EXAMPLES.values()]
    write(OUT/"sources.json",dict(hashes=hashes,files={str(p):sig(p)for p in inputs},
        kage_url=values["url"],kage_archive=values["archive"],gf_pdf=read(BOOK/"visible-standard.json")["pdf_sha256"],
        annex_b_pdf=B["pdf_sha256"],annex_c_pdf=C["pdf_sha256"],index_url=author["url"],index_version=author["blob"]))
    write(OUT/"routes.json",plan)
    print("external packets",len(hashes),"official",len(page))


def external(k):
    f=OUT/f"external/{file_key(k)}.json"
    assert read(OUT/"sources.json")["hashes"][k]==sig(f)
    a=read(f)
    assert a["key"]==k
    return a


if __name__=="__main__":
    collect()
