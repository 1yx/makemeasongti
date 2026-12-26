"""Measure bends of internal stroke boundaries for a saved corpus."""
from pathlib import Path
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from hashlib import sha256
from shapely.geometry import LineString
from engine.outlines import shape,parse
from bench.book.exposed import changes_of_direction
from bench.book.independent import read,save
from bench.book.artifacts import file_key
from bench.book.sweep import inspect_turns
import json


def test(k,g,code):
    ink=shape(parse(read(f"data/font-inputs/{ord(k):x}.json")["path"]))
    polys=[shape(parse(s))for s in g["strokes"]]
    lines=[LineString(m)for m in g["medians"]]
    issues=list(changes_of_direction(polys,lines,ink))
    for i,r in inspect_turns(polys,g["medians"],code):
        if r["height"]>=2 and r["area"]>=4 and r["reach"]>5:
            issues.append(dict(kind="起笔未扫过实心笔段",strokes=[i],geometry=r))
    return issues


def check_one(job):
    k,src,code=job
    raw=Path(src).read_bytes()
    g=json.loads(raw)
    return k,dict(sha256=sha256(raw).hexdigest(),issues=test(k,g,code))


def main():
    m=read("manifest.json")
    codes=read("order-reference.json")["codes"]
    for k,row in read("input.json").items():
        if row["official"]:
            codes[k]=row["official"]
    idx=read("contrast/manifest.json")
    ref=[]
    for row in idx:
        k=row["char"]
        entries=test(k,read(row["file"]),codes[k])
        if entries:
            ref.append(dict(char=k,group=row["group"],hits=entries,focus=row["focus"]))
    save(Path("contrast/new-edges.json"),ref)
    print(Counter(r["group"]for r in ref),flush=True)
    out=Path("interior")
    out.mkdir(exist_ok=True)
    state=Path("progress")/"edges.json"
    keys="".join(m)
    def status(i):
        save(state,dict(name="笔缘与扫过范围检查",done=i,total=len(m),keys=keys[i:i+8],batch=True))
    report={}
    status(0)
    with ProcessPoolExecutor(2)as pool:
        todo=[(k,str(p),codes[k])for k,p in m.items()]
        for i,(k,row)in enumerate(pool.map(check_one,todo,chunksize=16),1):
            if row["issues"]:report[k]=row["issues"]
            save(out/(file_key(k)+".json"),row)
            if i%48==0:status(i)
            if i%500==0:print(i,k,len(report),flush=True)
    save(Path("interior-alerts.json"),report)
    status(len(m))
    print(len(report),Counter(z["kind"]for group in report.values()for z in group))


if __name__=="__main__":
    main()
