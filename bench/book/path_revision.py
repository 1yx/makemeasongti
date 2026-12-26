"""Create content-addressed revision records without changing any parents."""
import argparse
from collections import Counter
from pathlib import Path
from hashlib import sha256
import json
from bench.book.independent import read,save
from bench.book.artifacts import file_key
from engine.retrace import trim_return


def propose(glyph,operation):
    changes=[]
    output=[]
    for i,stroke in enumerate(glyph["strokes"],1):
        path,n=operation(stroke)
        if n:
            changes.append(dict(stroke=i,operation=operation.__name__,removed=n))
        output.append(path)
    return dict(glyph,strokes=output),changes


def run(src,destination,operation):
    files=read(src)
    stage=destination/"glyphs"
    register=destination/"records.json"
    if register.exists():
        raise FileExistsError(register)
    stage.mkdir(parents=True,exist_ok=True)
    state=Path("progress")/"clean_paths.json"
    keys="".join(files)
    result={}
    count=Counter()
    for i,(k,name) in enumerate(files.items()):
        if i%250==0:
            save(state,dict(name="清理重叠的往返路径",done=i,total=len(files),keys=keys[i:i+8],batch=True))
        data=Path(name).read_bytes()
        glyph=json.loads(data)
        if glyph.get("char")!=k or len(glyph["medians"])!=len(glyph["strokes"]):
            raise ValueError(k)
        revised,events=propose(glyph,operation)
        if not events:
            continue
        if propose(revised,operation)[1]:
            raise ValueError("重复运行仍有修改 "+k)
        f=stage/(file_key(k)+".json")
        save(f,revised)
        result[k]=dict(changed=True,source=name,source_sha256=sha256(data).hexdigest(),
                       glyph_sha256=sha256(f.read_bytes()).hexdigest(),changes=events)
        count["characters"]+=1
        count["strokes"]+=len(events)
        count["parts"]+=sum(r["removed"]for r in events)
    save(register,result)
    save(state,dict(name="清理重叠的往返路径",done=len(files),total=len(files),keys="",batch=True))
    print(count)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("manifest",type=Path)
    p.add_argument("out",type=Path)
    args=p.parse_args()
    run(args.manifest,args.out,trim_return)
