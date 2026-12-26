"""Dynamic, resumable first drafts. Run from the frozen directory."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import traceback

base = Path.cwd()
plan = json.loads(Path("plan.json").read_bytes())


def worker(deep, layouts):
    sys.path.insert(0,str(base/"engine"))
    import split
    for line in sys.stdin:
        k = line.strip()
        try:
            split.project(k,strict=True,draft_first=not (deep or layouts),layouts_only=layouts)
        except Exception:
            traceback.print_exc()
        print("FINISHED " + k, flush=True)


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--worker",action="store_true")
    search=ap.add_mutually_exclusive_group()
    search.add_argument("--deep",action="store_true")
    search.add_argument("--layouts",action="store_true")
    ap.add_argument("--keys",type=Path,default=Path("extra.txt"))
    ap.add_argument("--out",type=Path,default=Path("first"))
    ap.add_argument("-j",type=int,default=5)
    args=ap.parse_args()
    if args.worker:
        worker(args.deep,args.layouts)
        return
    for p,h in plan["hashes"].items():
        if hashlib.sha256(Path(p).read_bytes()).hexdigest()!=h:
            raise ValueError("冻结源变化 "+p)
    out=args.out.resolve()
    keys="".join(args.keys.read_text().split())
    if not keys or len(keys)!=len(set(keys)) or not set(keys)<=set(Path("extra.txt").read_text()):
        raise ValueError("无效批次")
    for sub in ["detail","glyphs","done"]:
        (out/sub).mkdir(parents=True,exist_ok=True)
    env=dict(os.environ,OUTPUT=str(out),TARGETS="",ACTIVE_TARGETS=keys,
             SHAPE_BANK=str(base/"stroke-bank.npz"),OUTLINE_BANK=str(base/"outline-bank.npz"),
             PROMOTED_POOL=plan["pool"],RETRY_FROM="",LOCAL_RETRY="",OPENBLAS_NUM_THREADS="1",
             OMP_NUM_THREADS="1",PYTHONPATH=str(base))
    def done(k):
        return out/"done"/f"{k}.json"
    todo=iter([k for k in keys if not done(k).exists()])
    def run(i):
        with (out/f"split-{i}.log").open("a") as log:
            cmd=[sys.executable,__file__,"--worker"]
            if args.deep:
                cmd.append("--deep")
            if args.layouts:
                cmd.append("--layouts")
            with subprocess.Popen(cmd,env=env,stdin=-1,stdout=-1,stderr=subprocess.STDOUT,text=True) as p:
                for k in todo:
                    t=time.monotonic()
                    p.stdin.write(k+"\n")
                    p.stdin.flush()
                    for line in p.stdout:
                        if line.strip()=="FINISHED "+k:
                            break
                        log.write(line)
                        log.flush()
                    else:
                        raise RuntimeError(f"worker {i} stopped on {k}")
                    detail=out/"detail"/f"{k}.json"
                    if not detail.exists():
                        print("ERROR",k,flush=True)
                        continue
                    passed=json.loads(detail.read_bytes())["outline_gate"]["passed"]
                    if passed and not (out/"glyphs"/f"{k}.json").exists():
                        raise ValueError("缺少笔画稿 "+k)
                    status=dict(char=k,cut=passed,seconds=round(time.monotonic()-t,3),
                                detail=hashlib.sha256(detail.read_bytes()).hexdigest())
                    tmp=done(k).with_suffix(".tmp")
                    tmp.write_text(json.dumps(status,ensure_ascii=False))
                    tmp.replace(done(k))
                    print(k,int(passed),status["seconds"],flush=True)
                p.stdin.close()
                if p.wait():
                    raise RuntimeError("worker error")
    with ThreadPoolExecutor(args.j) as executor:
        list(executor.map(run,range(args.j)))
    missing=[k for k in keys if not done(k).exists()]
    if missing:
        raise RuntimeError("缺失 "+"".join(missing))


if __name__=="__main__":
    main()
