"""Finish eligible cuts in isolated chunks and preserve every original draft."""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from generate import verify_batch
from engine.quad_audit import audit_batch

base=Path.cwd()


def read(p):
    return json.loads(p.read_bytes())


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def finish(folder, out, batch):
    keys="".join(batch)
    first=out/("log-"+format(ord(keys[0]),"x"))
    env=dict(os.environ,OUTPUT=str(out),SHAPE_BANK=str(base/"stroke-bank.npz"),
             OUTLINE_BANK=str(base/"outline-bank.npz"),TARGETS="",ACTIVE_TARGETS=keys)
    for k in keys:
        detail=folder/"detail"/f"{k}.json"
        if sha(detail)!=read(folder/"done"/f"{k}.json")["detail"]:
            raise ValueError("切分草稿发生变化 "+k)
        for sub in ("detail","glyphs"):
            shutil.copyfile(folder/sub/f"{k}.json",out/sub/f"{k}.json")
        for suffix in ("-check","-qa","-qa-error"):
            p=out/"detail"/f"{k}{suffix}.json"
            if p.exists():
                raise ValueError("已有未完成的复核记录，请在新目录重试 "+k)
    with first.with_suffix(".log").open("a") as log:
        subprocess.run(["node","engine/finalize.mjs",keys],env=env,stdout=log,stderr=log,check=True)
        verify_batch(out,keys,["node","engine/verify.mjs"],env,log)
        subprocess.run([sys.executable,"engine/audit.py",str(out),keys],env=env,
                       check=True,stdout=log,stderr=log)
    audit_batch(out,keys)
    for k in keys:
        qa=out/"detail"/f"{k}-qa.json"
        g=out/"glyphs"/f"{k}.json"
        q=read(qa)
        if not ("quad_checks" in q and "ownership_checks" in q and "shape_checks" in q
                and q["verdict"]["glyph_sha256"]==sha(g)):
            raise ValueError("未完成检查 "+k)
        flag=out/"done"/f"{k}.json"
        tmp=flag.with_suffix(".tmp")
        tmp.write_text(json.dumps(dict(char=k,sha256=sha(g),qa=sha(qa)),ensure_ascii=False))
        tmp.replace(flag)
    print("finished",len(keys),keys,flush=True)


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("folder",type=Path)
    ap.add_argument("out",type=Path)
    ap.add_argument("--keys",type=Path,default=Path("extra.txt"))
    ap.add_argument("--follow",action="store_true")
    ap.add_argument("-j",type=int,default=2)
    args=ap.parse_args()
    out=args.out.resolve()
    for sub in ("detail","glyphs","done"):
        (out/sub).mkdir(exist_ok=True,parents=True)
    todo=dict.fromkeys("".join(args.keys.read_text().split()))
    running=set()
    last=time.monotonic()
    with ThreadPoolExecutor(args.j) as pool:
        while todo or running:
            for f in tuple(running):
                if f.done():
                    f.result()
                    running.remove(f)
            batch=[]
            waiting=False
            if len(running)<args.j:
                for k in list(todo):
                    flag=args.folder/"done"/f"{k}.json"
                    if not flag.exists() and args.follow:
                        waiting=True
                        continue
                    if flag.exists() and read(flag)["cut"] and not (out/"done"/f"{k}.json").exists():
                        batch.append(k)
                    else:
                        del todo[k]
                    if len(batch)==48:
                        break
                if batch and (len(batch)>=48 or not waiting or time.monotonic()-last>90):
                    for k in batch:
                        del todo[k]
                    running.add(pool.submit(finish,args.folder,out,batch))
                    last=time.monotonic()
                    continue
                if waiting and not running and time.monotonic()-last>1200:
                    raise RuntimeError("上游批次停止，请检查未生成的字")
            if todo or running:
                time.sleep(2)


if __name__=="__main__":
    main()
