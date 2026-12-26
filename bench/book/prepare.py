"""Freeze a complete CSV inventory in an isolated production directory."""
import argparse
import csv
import hashlib
import json
import shutil
import subprocess
from pathlib import Path
import numpy as np


def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def inventory(source, standard):
    with standard.open(encoding="utf-8-sig") as f:
        official = list(csv.DictReader(f, delimiter="\t"))
    codes = {}
    for i, row in enumerate(official, 1):
        k = row["汉字"]
        code = row["笔顺码（1横2竖3撇4点/捺5折）"]
        if (int(row["总表序号"]) != i or len(code) != int(row["笔画数"])
                or not code or set(code) - set("12345") or k in codes):
            raise ValueError("官方笔顺表异常 " + k)
        codes[k] = code
    with source.open(encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    data = {}
    for row in rows:
        k = row["character"]
        if len(k) != 1 or k in data:
            raise ValueError("字表重复或非单字 " + k)
        data[k] = dict(count=int(row["stroke_count"]), official=codes.get(k))
    if len(codes) != 8105 or list(data)[:8105] != list(codes):
        raise ValueError("官方表与 CSV 顺序不一致")
    return data


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out", type=Path)
    ap.add_argument("--repo", type=Path, default=Path("../.."))
    ap.add_argument("--source", type=Path, default=Path("build/dual_current"))
    ap.add_argument("--csv", type=Path, default=Path.home()/"Repositories/gsc_db.csv/gsc_db.csv")
    args = ap.parse_args()
    root, src, out = args.repo.resolve(), args.source.resolve(), args.out.resolve()
    tsv = root/"vendor/gsc/汉字笔顺表_通用规范汉字8105.tsv"
    table = inventory(args.csv, tsv)
    previous = json.loads((src/"results.json").read_bytes())
    if not previous.keys() <= table.keys():
        raise ValueError("字表未覆盖原验证集")
    pool = src / f"round{json.loads((src/'summary.json').read_bytes())['round']:02d}"
    extra = "".join(k for k in table if k not in previous)
    out.mkdir(parents=True)
    (out/"input.json").write_text(json.dumps(table, ensure_ascii=False))
    (out/"extra.txt").write_text(extra)
    (out/"data/font-inputs").mkdir(parents=True)
    for path in Path("data").iterdir():
        if path.name not in {"font-inputs","catalog.json"}:
            (out/path).symlink_to(path.resolve())
    for name in ["vendor","node_modules","fixtures","package.json"]:
        (out/name).symlink_to(Path(name).resolve())
    for name in ["engine","geometry","bench"]:
        shutil.copytree(name,out/name,ignore=shutil.ignore_patterns("__pycache__",".cache"))
    shutil.copyfile("generate.py",out/"generate.py")
    subprocess.run(["node","bench/book/expand.mjs",root,out],check=True)
    cat=json.loads((out/"data/catalog.json").read_bytes())["characters"]
    inputs = [tsv,args.csv,src/"results.json",src/"stroke-bank.npz",
              pool/"pool.json",pool/"outline-bank.npz",pool/"quad-veto.json"]
    plan = dict(source=str(src), pool=str(pool/"pool.json"), hashes={str(p):digest(p) for p in inputs},
                total=len(table), extra=len(extra),
                conflicts={k:[v["count"],cat[k]["count"]] for k,v in table.items() if v["count"]!=cat[k]["count"]})
    (out/"plan.json").write_text(json.dumps(plan,ensure_ascii=False,indent=2))
    roles = json.loads(subprocess.check_output(["node","engine/outline_labels.mjs"],cwd=out,
                       input=json.dumps(dict(files={},targets=extra),ensure_ascii=False).encode()))["roles"]
    if set(roles)!=set(extra):
        raise ValueError("缺少新增字的结构角色")
    with np.load(pool/"outline-bank.npz") as bank:
        meta=json.loads(bank["meta"].item())
    meta["roles"].update(roles)
    np.savez_compressed(out/"outline-bank.npz",meta=json.dumps(meta,ensure_ascii=False,allow_nan=False))
    shutil.copyfile(src/"stroke-bank.npz",out/"stroke-bank.npz")
    print(plan)


if __name__ == "__main__":
    main()
