"""Re-open only superseded parent versions, retaining old signatures for traceability.

After running, inspect each changed panel and update the corresponding dated
review notes. This script only refreshes the evidence, never the final ledger.
"""
from draft_shapes8 import OUT,BOOK,ROOT,load_source,read,write,sha,delta,digest,file_key,latest,ref
from draft_shapes8_direction import layout
from draft_shapes8_controls import run as controls
from draft_shapes6_measure import observe
from draft_shapes6_panels import render


def changed_pens(old,new):
    assert old["char"]==new["char"]
    return {field:[i for i,(a,b) in enumerate(zip(old[field],new[field],strict=True),1)if a!=b]
            for field in ("strokes","medians")}


def refresh():
    q=read(OUT/"queue.json")
    current=latest(q)
    visual=read(OUT/"plates/witness.json")
    vectors=read(OUT/"directions.json")
    geometry=read(OUT/"geometry.json")
    records=read(OUT/"records.json")
    updates={}
    for n,(k,z) in enumerate(q.items(),1):
        p=current.get(k)
        if not p or "repairs"in p.parts or not p.is_relative_to(ROOT):
            raise RuntimeError("用户版或冲突版另行处理")
        version=sha(p)
        if version==z["source_glyph_sha256"]:continue
        old=load_source(k,z)
        revised=dict(z,source_glyph_sha256=version,source_file_group=p.parents[1].name,file=str(p.relative_to(ROOT)))
        post=BOOK/f"postflight/records/{file_key(k)}.json"
        b=read(post) if post.is_file()else {}
        revised["browser_modified"]=b.get("sha256")==version and b.get("unchanged")is False
        if revised["browser_modified"] and not b.get("complete"):raise RuntimeError("等待新版落盘")
        new=load_source(k,revised)
        updates[k]=dict(prior=z["source_glyph_sha256"],current=version,fields=changed_pens(old,new),
                        previous_note=records[k]["basis"])
        source,raw=ref(k,revised,OUT)
        obs=observe(new,z["sequence"],source["kage"]["segments"])
        obs.update(source_sha256=version,display_delta=delta(raw,new["strokes"]))
        geometry[k]=obs
        vectors[k]=layout(k,revised,f"directions{n}")
        q[k]=revised
        print(k,n,p.parents[1].name,updates[k]["fields"])
    if not updates:
        print("no parent updates")
        return
    for name,keys in visual.items():
        if set(keys)&set(updates):render(keys,q,name,True,root=OUT)
    path=OUT/"refresh.json"
    history=read(path)if path.is_file()else []
    history.append(updates)
    write(path,history)
    write(OUT/"directions.json",vectors)
    write(OUT/"queue.json",q)
    write(OUT/"geometry.json",geometry)
    if set(updates)&set(read(OUT/"samples.json")):controls()


if __name__=="__main__":
    refresh()
