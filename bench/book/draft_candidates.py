"""Materialize diagnostic drafts in isolation. Never promote a failed segmentation."""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
BOOK = ROOT / "build/book_11062"
GROUP = os.environ.get("BOOK_DRAFT_GROUP","drafts")
if GROUP not in ("drafts","repairs","recovered_review"):
    raise ValueError("未知候选目录")
OUT = BOOK / GROUP
DATA = BOOK / "data"
BASE = ROOT / "build/dual_round10_inc03"


def read(p):
    return json.loads(p.read_bytes())


def save(p, v):
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(v, ensure_ascii=False, separators=(",", ":"),allow_nan=False))
    tmp.replace(p)


def source():
    if GROUP in ("repairs","recovered_review"):
        return {k:BOOK/r["folder"] for k,r in read(OUT/"manifest.json").items()}
    return {k: Path(r["folder"]) for k,r in read(BASE / "results.json").items()
            if r["state"]=="切分待复核"}


def stage(d,k,cut,paths,guides,info):
    detail=dict(cut,guides=guides,review_outlines=paths,candidate_evidence=info)
    assert len(paths)==len(guides)==len(cut["names"])
    if GROUP=="recovered_review":
        # A review uses a version-bound copy of the published geometry.
        assert cut["review_source_sha256"] and cut["outline_gate"]["passed"]
    else:
        assert not cut["outline_gate"]["passed"]
    save(d/"detail"/f"{k}.json",detail)
    save(d/"glyphs"/f"{k}.json",dict(char=k,strokes=paths,medians=guides))


def qa_run(d,keys,*,already_finalized=False):
    """Finalize and measure serialized paths. Preserve the historical failed gate."""
    env=dict(os.environ,OUTPUT=str(d),OPENBLAS_NUM_THREADS="1",OMP_NUM_THREADS="1",
             PYTHONDONTWRITEBYTECODE="1",PYTHONPATH=str(BOOK),TARGETS="",OUTLINE_BANK=str(BOOK/"outline-bank.npz"))
    for start in range(0,len(keys),40):
        batch=keys[start:start+40]
        for phase,cmd in [("finalize",["node","engine/finalize.mjs"]),
                          ("verify",["node","engine/verify.mjs"]),
                          ("audit",[sys.executable,"engine/audit.py",str(d)])]:
            if phase=="finalize" and already_finalized:
                continue
            print(start,phase,batch,flush=True)
            with (d/(phase+".log")).open("a") as f:
                proc=subprocess.run(cmd+[batch],cwd=BOOK,env=env,stdout=f,stderr=f)
                if proc.returncode:
                    print("阶段异常",phase,proc.returncode,flush=True)
        ready="".join(k for k in batch if (d/"detail"/f"{k}-qa.json").exists())
        if ready:
            subprocess.run([sys.executable,"-c","from engine.quad_audit import audit_batch; "
                            "from pathlib import Path; import sys; audit_batch(Path(sys.argv[1]),sys.argv[2])",str(d),ready],
                           cwd=BOOK,env=env,check=True)
        for k in ready:
            q=read(d/"detail"/f"{k}-qa.json")
            h=hashlib.sha256((d/"glyphs"/f"{k}.json").read_bytes()).hexdigest()
            if h != q["verdict"]["glyph_sha256"] or "quad_checks" not in q:
                raise ValueError("验收版本不一致 " + k)


def initial(d):
    issues=read(OUT/"issues.json")
    keys=""
    for k,f in source().items():
        if issues[k]:
            continue
        cut=read(f/"detail"/f"{k}.json")
        stage(d,k,cut,cut["review_outlines"],cut["guides"],dict(origin="stored-cut"))
        keys+=k
    return keys


if __name__=="__main__":
    folder=OUT/"pass0"
    if folder.exists():
        raise FileExistsError(folder)
    qa_run(folder,initial(folder))
