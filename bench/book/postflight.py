"""Replay existing checks on isolated copies, with additional direct Kai data.

Never mutate a submitted path. A browser repair is a new, unreviewed draft.
Results are signed by source content, including the mask and reference check.
Old QA is not edited. The original geometry, overlap, shape, undercoverage and
cross-font checks run unchanged. Independent reports remain separate.
"""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from threading import Lock

from generate import verify_batch
from engine.quad_audit import apply_quad
from bench.book.artifacts import file_key
from bench.book.current import Inventory,read
from bench.book.independent import save

BASE=Path.cwd()
OUT=BASE/"postflight"
JOBS=BASE/"progress"


def digest(data):
    return sha256(data).hexdigest()


def get_source(k,p,index):
    dirs=[p.parents[1]]
    original=index.history.get(k)
    if original:
        dirs.append(Path(original["folder"]))
    dirs+=[BASE/s for s in ("drafts","repairs","solid","final","recovered","first")]
    for d in dirs:
        file=d/"detail"/(k+".json")
        if file.is_file():
            return file
    return None


def selected(files,index):
    todo=[]
    for k,fn in files.items():
        p=Path(fn)
        key=file_key(k)+".json"
        q=OUT/"records"/key
        pre=p.parents[1]/"detail"/(k+"-qa.json")
        # Every changed version needs new QA. Existing non-MMH verdicts
        # can also be checked when a new *direct* trajectory is available.
        cut_dir=p.parents[1]
        if pre.exists() and (k in index.history or cut_dir.name=="recut"):
            continue
        ref=BASE/"quad"/key
        cross=read(ref,{})
        if pre.exists() and not cross.get("reference"):
            continue
        h=digest(p.read_bytes())
        if cross.get("sha256")!=h:
            continue
        qh=digest(ref.read_bytes())
        old=read(q,{})
        if old.get("sha256")==h and old.get("quad_sha256")==qh and old.get("complete"):
            continue
        detail=get_source(k,p,index)
        if not detail:
            raise ValueError("缺原始切分记录 "+k)
        todo.append((k,p,detail,h,qh))
    return todo


def run_batch(batch):
    d=Path(tempfile.mkdtemp(prefix="run-",dir=OUT))
    (d/"detail").mkdir()
    (d/"glyphs").mkdir()
    active=[]
    for k,path,detail,h,qh in batch:
        candidate=path.read_bytes()
        if digest(candidate)!=h:
            continue
        source=read(detail)
        if len(source["names"])!=len(json.loads(candidate)["medians"]):
            print("笔数与旧单不同，需重新匹配",k,flush=True)
            continue
        qa=d/"detail"/(k+".json")
        shutil.copyfile(detail,qa)
        (d/"glyphs"/(k+".json")).write_bytes(candidate)
        # verify.mjs expects a completed measurement. Use the matching
        # independent measurement of the submitted glyph, not a stub.
        measure=Path("inspection")/(file_key(k)+".json")
        if read(measure,{}).get("sha256")!=h:
            continue
        shutil.copyfile(measure,qa.with_name(k+"-check.json"))
        active.append((k,path,detail,h,qh))
    chars="".join(t[0] for t in active)
    if not chars:
        return
    env=dict(os.environ,OUTPUT=str(d),SHAPE_BANK=str(BASE/"stroke-bank.npz"),
             OUTLINE_BANK=str(BASE/"outline-bank.npz"),TARGETS="",ACTIVE_TARGETS=chars)
    with (d/"browser.log").open("a") as log:
        verify_batch(d,chars,["node","engine/verify.mjs"],env,log)
        subprocess.run([sys.executable,"engine/audit.py",str(d),chars],env=env,
                       check=True,stdout=log,stderr=log)
    for k,p,detail,h,qh in active:
        name=file_key(k)+".json"
        raw=p.read_bytes()
        ref=(BASE/"quad"/name).read_bytes()
        if digest(raw)!=h or digest(ref)!=qh:
            continue
        cross=json.loads(ref)
        qa=read(d/"detail"/(k+"-qa.json"),{})
        if not qa:
            print("浏览器未产出结果",k,flush=True)
            continue
        submitted=json.loads(raw)
        test=(d/"glyphs"/(k+".json")).read_bytes()
        if digest(test)!=qa["verdict"]["glyph_sha256"]:
            raise ValueError("复验版本异常 "+k)
        same=submitted==json.loads(test)
        if same:
            apply_quad(qa,cross["measurement"])
        record=dict(sha256=h,quad_sha256=qh,reference=cross.get("reference"),
                    complete=True,unchanged=same,folder=d.name,source=str(detail),
                    source_detail_sha256=digest(detail.read_bytes()),qa=qa)
        save(OUT/"records"/name,record)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest",type=Path)
    parser.add_argument("-j",type=int,default=1)
    opts=parser.parse_args()
    (OUT/"records").mkdir(exist_ok=True,parents=True)
    JOBS.mkdir(exist_ok=True)
    index=Inventory(BASE)
    todo=selected(read(opts.manifest),index)
    print("待复验",len(todo),flush=True)
    pending=dict.fromkeys(x[0] for x in todo)
    report=JOBS/"postflight.json"
    lock=Lock()
    def estimate():
        save(report,dict(name="成稿复验",done=len(todo)-len(pending),total=len(todo),
                         keys="".join(pending)[:8],batch=True))
    def worker(batch):
        run_batch(batch)
        with lock:
            for x in batch:
                pending.pop(x[0])
            estimate()
            print(len(todo)-len(pending),batch[-1][0],flush=True)
    estimate()
    with ThreadPoolExecutor(max_workers=opts.j) as pool:
        list(pool.map(worker,[todo[n:n+32] for n in range(0,len(todo),32)]))
    stats=Counter()
    for k,_,_,h,_ in todo:
        r=read(OUT/"records"/(file_key(k)+".json"),{})
        stats[("incomplete" if r.get("sha256")!=h else "modified" if not r["unchanged"]
               else r["qa"]["verdict"]["verdict"])]+=1
    print(stats,flush=True)


if __name__=="__main__":
    main()
