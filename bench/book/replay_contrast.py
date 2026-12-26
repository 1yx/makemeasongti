"""Benchmark legacy diagnostics against signed, immutable human examples.

Never elevated to independent evidence. Some historical splits are no longer
available. Capture which metadata was borrowed for legacy classification and
report separately the browser's verdict and geometry/shape diagnostics.
Never pass a modified browser copy as evidence on the submitted data.
"""
from collections import Counter,defaultdict
from hashlib import sha256
from pathlib import Path
import os
import shutil
import subprocess
import sys
from bench.book.artifacts import file_key
from bench.book.current import Inventory
from bench.book.independent import read,save,inspect
from bench.book.postflight import get_source
from bench.book.bulk_quad import inspect as quad

ROOT=Path.cwd()
OUT=ROOT/"contrast"/"legacy"
JOB=Path("progress/legacy-test.json")


def prepare(row,index,selection):
    k=row["char"]
    work=OUT/row["group"]
    glyph=Path(row["file"])
    original=glyph.read_bytes()
    if sha256(original).hexdigest()!=row["sha256"]:
        raise ValueError("原验证样本改变")
    meta=get_source(k,Path(selection[k]),index)
    if not meta:
        return None
    source=read(meta)
    if len(source["names"])!=len(read(glyph)["strokes"]):
        return None
    (work/"detail").mkdir(parents=True,exist_ok=True)
    (work/"glyphs").mkdir(parents=True,exist_ok=True)
    shutil.copyfile(glyph,work/"glyphs"/(k+".json"))
    shutil.copyfile(meta,work/"detail"/(k+".json"))
    save(work/"detail"/(k+"-check.json"),inspect(k,glyph))
    return dict(row,folder=str(work),meta=str(meta),meta_sha256=sha256(meta.read_bytes()).hexdigest())


def report(row):
    k=row["char"]
    work=Path(row["folder"])
    submitted=read(row["file"])
    seen=read(work/"glyphs"/(k+".json"))
    if seen!=submitted:
        raise ValueError("回归过程中成稿变动")
    qa=read(work/"detail"/(k+"-qa.json"))
    v=qa["verdict"]
    suspect=set(v["suspect_strokes"])
    shape={s["stroke"] for s in qa.get("shape_checks",()) if s.get("suspect")}
    _,q=quad((k,row["file"]))
    direct={i for event in q["issues"]for i in event["strokes"]}
    targets=set(row["focus"])
    return dict(row,verdict=v["verdict"],reasons=v["reasons"],
                suspect=sorted(suspect),shape=sorted(shape),cross=sorted(direct),
                issues=q["issues"],target_hits=sorted((suspect|direct)&targets),
                shape_hits=sorted(shape&targets),missed=sorted(targets-(suspect|direct)))


def main():
    manifest=read("contrast/manifest.json")
    selection=read("manifest.json")
    index=Inventory(ROOT)
    OUT.mkdir(exist_ok=True,parents=True)
    src=Path("engine/verify.mjs").read_text()
    a=src.index("          if (metrics.strokes.some(")
    b=src.index("          return { metrics, medians, strokes, patches };",a)
    # Load the original measuring and judging code without repairs. The module
    # remains separate, and a decoded comparison below enforces immutability.
    script=Path("engine/verify-legacy-fixtures.mjs")
    script.write_text(src[:a]+src[b:])
    report_rows=[]
    unavailable=[]
    total=len(manifest)
    groups=defaultdict(list)
    for r in manifest:
        groups[r["group"]].append(r)
    with (OUT/"console.log").open("a")as stream:
        for group,rows in groups.items():
            work=OUT/group
            for step in range(0,len(rows),24):
                batch=rows[step:step+24]
                save(JOB,dict(name="历史样本回归",done=len(report_rows)+len(unavailable),
                              keys="".join(t["char"]for t in batch)[:8],total=total,batch=True))
                ready=[]
                for r in batch:
                    item=prepare(r,index,selection)
                    if item:
                        ready.append(item)
                    else:
                        unavailable.append(r)
                if not ready:
                    continue
                keys="".join(t["char"]for t in ready)
                env=dict(os.environ,OUTPUT=str(work),SHAPE_BANK=str(ROOT/"stroke-bank.npz"),
                         OUTLINE_BANK=str(ROOT/"outline-bank.npz"),TARGETS="",ACTIVE_TARGETS=keys)
                for cmd in (["node",str(script),keys],[sys.executable,"engine/audit.py",str(work),keys]):
                    subprocess.run(cmd,env=env,stdout=stream,stderr=stream,check=True)
                report_rows.extend(map(report,ready))
                print(group,len(report_rows),len(unavailable),keys[-1],flush=True)
                save(OUT/"rows.json",dict(rows=report_rows,missing=unavailable))
    save(JOB,dict(name="历史样本回归",done=total,total=total,keys="",batch=True))
    totals=defaultdict(Counter)
    for r in report_rows:
        totals[r["group"]].update(glyphs=1,flagged=bool(r["issues"] or r["verdict"]!="machine_pass"),
                                  target_hits=len(r["target_hits"]),targets=len(r["focus"]),
                                  shape_hits=len(r["shape_hits"]),shape_flags=bool(r["shape"]))
    save(OUT/"summary.json",dict(counts=totals,unavailable=len(unavailable)))
    print(dict(totals),len(unavailable))


if __name__=="__main__":
    main()
