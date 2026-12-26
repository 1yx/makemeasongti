"""Import externally annotated reference sheets as movements, never verdicts.

A sheet indexes only independently collected strokes, serials of the GF
table or external trajectory records. The paper and movements are frozen
and checked here without reading any submitted Song geometry.
"""
from pathlib import Path
from hashlib import sha256
from functools import lru_cache
from collections import Counter
import json
import argparse
import numpy as np

from bench.book.kage import digest
from bench.book.independent import read,save
from bench.book.artifacts import file_key


@lru_cache(maxsize=128)
def checked(path):
    return digest(path)


@lru_cache(maxsize=12)
def graphic_lines(path):
    with path.open("rb")as f:
        return [r.strip() for r in f]


def verify_entry(item,inventory,library,visible):
    char=item["char"]
    j=item["slot"]
    if len(char)!=1 or j<1:
        raise ValueError("外部参考笔号无效")
    if item.get("line") is not None:
        f=item["file"]
        n=item["line"]
        if n<1 or f not in library:
            raise ValueError("缺轨迹库声明")
        line=graphic_lines(library[f])[n-1]
        if sha256(line).hexdigest()!=item["sha256"]:
            raise ValueError("外部轨迹行摘要不符")
        x=json.loads(line)
        if x["character"]!=char or j>len(x["medians"]) or len(x["medians"][j-1])<2:
            raise ValueError("外部实样笔号或字头不符")
    elif item.get("page") and item.get("serial"):
        if (char not in inventory or not inventory[char]["official"]
                or j>len(inventory[char]["official"]) or item.get("red_pixels",0)<=0):
            raise ValueError("缺官方序号或红墨")
        page=item["page"]
        if page not in visible:
            visible[page]=read(f"visible-standard/{page}.json")
        sample=visible[page][char]
        if len(sample["marks"])<j or not sample["marks"][j-1] or sample["page"]!=page:
            raise ValueError("印刷资料缺笔")
    else:
        raise ValueError("无逐笔来源")


def import_folder(folder,inv,codes):
    root=Path.cwd().parents[1]
    index=read(folder/"index.json")
    sources=folder/"sources.json"
    label=digest(sources)
    files=read(sources)["files"]
    library={n:root/n for n in files}
    for name,expected in files.items():
        if checked(library[name])!=expected:
            raise ValueError("参考资料变更 "+name)
    visible={}
    for k,entry in index.items():
        if len(k)!=1:
            raise ValueError("字头格式异常")
        name=file_key(k)+".json"
        code=inv[k]["official"]or codes[k]
        if entry["path"]!="reference/"+name or entry["origin"]!="origin/"+name:
            raise ValueError("字头路径异常")
        source=folder/entry["path"]
        proof=folder/entry["origin"]
        if digest(source)!=entry["sha256"] or digest(proof)!=entry["origin_sha256"]:
            raise ValueError("外部参考版本不符")
        specimen=read(source)
        origin=read(proof)
        if (specimen["char"]!=k or origin["char"]!=k or entry["count"]!=len(code)
                or entry["code"]!=code or origin["ref_code"]!=code
                or len(specimen["medians"])!=len(code) or len(origin["slots"])!=len(code)
                or origin["source_files_sha256"]!=label):
            raise ValueError("整字参考笔位或索引不同 "+k)
        for i,(stroke,m)in enumerate(zip(origin["slots"],specimen["medians"]),1):
            if (stroke["pen"]!=i or len(m)<2 or not np.isfinite(m).all()
                    or np.linalg.norm(np.diff(m,axis=0),axis=1).sum()<1):
                raise ValueError("中线或笔次无效 "+k)
            verify_entry(stroke,inv,library,visible)
        yield k,dict(rule="逐笔外部标注",atlas=str(folder),code=code,
                     axes=specimen["medians"],source=entry["sha256"],origin=entry["origin_sha256"],
                     reference=entry["method"],slot_count=len(origin["slots"]))


def build(folders,out):
    inv=read("input.json")
    codes=read("order-reference.json")["codes"]
    rows={}
    versions={}
    for folder in map(Path,folders):
        for k,rec in import_folder(folder,inv,codes):
            if k in rows:
                raise ValueError("多份参考需先独立核实")
            rows[k]=rec
        for file in [folder/"index.json",folder/"sources.json"]:
            versions[str(file)]=digest(file)
    save(out,dict(rows=rows,versions=versions,interpreter=digest(Path(__file__))))
    print(len(rows),sum(len(d["axes"])for d in rows.values()),Counter(d["reference"]for d in rows.values()))


if __name__=="__main__":
    cli=argparse.ArgumentParser()
    cli.add_argument("folders",nargs="+")
    cli.add_argument("--out",type=Path,required=True)
    o=cli.parse_args()
    build(o.folders,o.out)
