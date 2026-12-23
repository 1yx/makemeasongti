"""Expand the five-axis reference bank from completed, independently audited glyphs."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import shutil
import sys
from tempfile import TemporaryDirectory

import numpy as np

from generate import generate, root
from engine import outline_bank, shape_guard
from engine.admission import digest, production_seeds, read, vetoes
from engine.reference_pool import expand, load_candidate
from engine.rejected_layout import policies, fingerprint


def save(path, value):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False))
    tmp.replace(path)


def sources(base, chars=None):
    """Support both a normal generation folder and the split 7,917-character run."""
    if (base / "core.txt").exists():
        groups = {base / name: (base / (name + ".txt")).read_text()
                  for name in ("core", "extra")}
    else:
        groups = {base: chars or "".join(sorted(p.stem for p in (base / "detail").glob("?.json")))}
    found = {}
    for folder, keys in groups.items():
        for k in "".join(keys.split()):
            if k in found:
                raise ValueError("重复输入 " + k)
            found[k] = folder
    keys = "".join(found) if chars is None else chars
    if not keys or len(set(keys)) != len(keys) or set(keys) - found.keys():
        raise ValueError("请检查目标字表")
    return {k: (found[k], 0) for k in keys}


def stamp(folder, k):
    path = folder / "detail" / f"{k}.json"
    raw = path.read_bytes()
    files = [digest(raw)]
    if json.loads(raw)["outline_gate"]["passed"]:
        error = folder / "detail" / f"{k}-qa-error.json"
        qa = folder / "detail" / f"{k}-qa.json"
        if error.exists() and qa.exists():
            raise ValueError("验收记录冲突 " + k)
        files.extend(digest(f.read_bytes()) for f in (
            folder / "glyphs" / f"{k}.json", error if error.exists() else qa))
    return fingerprint(files)


def snapshot(latest):
    return {k: stamp(folder, k) for k, (folder, _) in latest.items()}


@contextmanager
def runtime(base):
    # Use the extended font inputs but always use today's engine, not the old
    # engine copied into the source run. Nothing is written under the source.
    old = os.environ.get("PYTHONPATH")
    cwd = Path.cwd()
    try:
        with TemporaryDirectory(prefix="reference-round-") as tmp:
            work = Path(tmp)
            for name in ("bench", "geometry", "vendor", "node_modules", "fixtures", "package.json"):
                (work / name).symlink_to(root / name)
            shutil.copytree(root / "engine", work / "engine", ignore=shutil.ignore_patterns("__pycache__"))
            data = work / "data"
            data.mkdir()
            for p in (root / "data").iterdir():
                alt = base / "extended/data" / p.name
                (data / p.name).symlink_to(alt if p.name in ("catalog.json", "font-inputs")
                                           and alt.exists() else p)
            os.environ["PYTHONPATH"] = str(work)
            os.chdir(work)
            try:
                yield
            finally:
                os.chdir(cwd)
    finally:
        if old is None:
            os.environ.pop("PYTHONPATH", None)
        else:
            os.environ["PYTHONPATH"] = old


def policy():
    seeds = production_seeds(Path("data"), vetoes())
    files = [Path("data/catalog.json"), Path("data/candidates/stroke_atlas/summaries.js"),
             root / "generate.py", root / "reference_rounds.py",
             *sorted((root / "engine").glob("*.py")), *sorted((root / "engine").glob("*.mjs")),
             *sorted((root / "geometry").glob("*.mjs")), root / "bench/stroke_summary.py",
             root / "bench/strict_ids.py"]
    return dict(seeds={k: row[1] for k, row in seeds.items()},
                kai=digest(Path("data/kai-patches.json").read_bytes()),
                rules=fingerprint(policies()), dimensions=digest((root / "bench/stroke_dimensions.mjs").read_bytes()), inputs=[digest(p.read_bytes()) for p in files])


def read_bank(file):
    with np.load(file) as data:
        return json.loads(data["meta"].item())


def build_base(out, chars):
    bank = out / "outline-bank.npz"
    if not bank.exists():
        tmp = out / "initial.npz"
        outline_bank.build(tmp, "", chars, None)
        tmp.replace(bank)
    shape = out / "stroke-bank.npz"
    if not shape.exists():
        tmp = out / "shape.npz"
        shape_guard.save_bank(tmp, "")
        tmp.replace(shape)
    seal = out / "banks.json"
    hashes = {f.name: digest(f.read_bytes()) for f in (bank, shape)}
    if seal.exists() and hashes != read(seal):
        raise ValueError("初始参考库发生变化")
    save(seal, hashes)
    return read_bank(bank)


def rerun(keys, folder, workers, latest, rnd, size):
    for start in range(0, len(keys), size):
        chars = keys[start:start+size]
        dest = folder / f"batch{start//size+1:04d}"
        if not dest.exists():
            # A worker crash cannot make a partial batch look complete.
            with TemporaryDirectory(dir=folder) as tmp:
                work = Path(tmp) / "work"
                work.mkdir()
                generate(chars, work, min(len(chars), workers), "", frozen=folder, strict=True)
                for k in chars:
                    load_candidate(work, k)
                save(work / "done.json", {k: stamp(work, k) for k in chars})
                work.rename(dest)
        if read(dest / "done.json") != {k: stamp(dest, k) for k in chars}:
            raise ValueError("重跑批次发生变化 " + str(dest))
        for k in chars:
            latest[k] = (dest, rnd)
        print("round", rnd, "processed", start+len(chars), "/", len(keys), flush=True)


def run(base, out, chars=None, workers=4, size=96, max_rounds=None):
    base, out = base.resolve(), out.resolve()
    if base == out or out in base.parents or base in out.parents or (root / "data") in (out, *out.parents):
        raise ValueError("请使用独立输出目录")
    if (base / "report/summary.json").exists() and chars is None:
        summary = read(base / "report/summary.json")
        if not summary.get("done") or summary["counts"].get("执行异常"):
            raise ValueError("首轮尚未完成或存在执行异常")
    latest = sources(base, chars)
    try:
        inputs = snapshot(latest)
    except FileNotFoundError as e:
        raise ValueError("首轮尚未完成或缺少验收文件 " + str(e.filename)) from e
    out.mkdir(parents=True, exist_ok=True)
    with runtime(base):
        config = dict(source=str(base), chars="".join(latest), batch_size=size,
                      inputs=inputs, policy=policy())
        plan = out / "plan.json"
        if plan.exists():
            if config != read(plan):
                raise ValueError("输入、引擎或审核规则已变，请使用新的输出目录")
        elif any(out.iterdir()):
            raise ValueError("输出目录已被占用")
        else:
            save(plan, config)
        bank = build_base(out, config["chars"])
        rules = policies()
        initial = len(bank["labels"])
        rnd = 1
        while True:
            folder = out / f"round{rnd:02d}"
            folder.mkdir(exist_ok=True)
            stage = folder / "selection.json"
            if stage.exists():
                result = read(stage)
                file = folder / "outline-bank.npz"
                if digest(file.read_bytes()) != result["bank_sha256"]:
                    raise ValueError("冻结的轮廓库已变化")
                bank = read_bank(file)
            else:
                if config["policy"] != policy():
                    raise ValueError("审核或参考数据变化，停止递归")
                result = expand(bank, latest, rules, rnd)
                if any(stamp(f, k) != inputs[k] for k, (f, n) in latest.items() if n == 0):
                    raise ValueError("首轮结果在筛选期间变化")
                file = folder / "outline-bank.npz"
                np.savez_compressed(file, meta=json.dumps(bank, ensure_ascii=False, allow_nan=False))
                result["bank_sha256"] = digest(file.read_bytes())
                save(stage, result)
            pending = "".join(k for k in latest if result["states"][k] != "通过")
            status = ("全部通过" if not pending else "无新增样本" if not result["added"]
                      else "达到轮次上限" if max_rounds is not None and rnd > max_rounds
                      else "重跑中")
            summary = dict(round=rnd, status=status, counts=result["counts"], initial=initial,
                           total=result["total"], added=len(result["added"]), pending=len(pending))
            print(summary, flush=True)
            save(out / "summary.json", summary)
            save(out / "results.json", {k: dict(folder=str(f), round=n, state=result["states"][k])
                                         for k, (f, n) in latest.items()})
            save(out / "references.json", bank["promotions"])
            if status != "重跑中":
                return summary
            shape = folder / "stroke-bank.npz"
            if not shape.exists():
                shape.symlink_to(out / "stroke-bank.npz")
            rerun(pending, folder, workers, latest, rnd, size)
            rnd += 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--chars", type=Path, help="optional target text file")
    parser.add_argument("--max-rounds", type=int, help="maximum reruns, 0 for selection only")
    parser.add_argument("--batch-size", type=int, default=96)
    parser.add_argument("-j", type=int, default=4)
    args = parser.parse_args()
    if args.batch_size < 1 or args.j < 1 or (args.max_rounds is not None and args.max_rounds < 0):
        parser.error("invalid round, worker or batch limit")
    run(args.source, args.out, "".join(args.chars.read_text().split()) if args.chars else None,
        args.j, args.batch_size, args.max_rounds)
