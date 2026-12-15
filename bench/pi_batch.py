"""Audit a completed GSC round independently of its machine quality flags."""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pi_review import missing_image, read, review, write


def quarantine(base, chars):
    root = base / "pi-kaishu"
    affected = set()
    for c in chars:
        path = root / f"{c}.json"
        if not path.exists():
            continue
        rec = read(path)
        if missing_image(rec["issues"]):
            affected.update(rec["batch"])
    if not affected:
        return ""
    archive = root / "unreadable"
    archive.mkdir(exist_ok=True)
    for c in chars:
        if c not in affected:
            continue
        path = root / f"{c}.json"
        if path.exists():
            path.rename(archive / f"{c}-{len(list(archive.glob(c + '-*.json')))}.json")
    return "".join(k for k in chars if k in affected)


def run(base, jobs):
    chars = read(base / "done.json")["batch"]
    plan = read(base.parent / "plan.json")
    n = int(base.name.removeprefix("round"))
    if chars != plan["chars"][(n - 1) * plan["width"] : n * plan["width"]]:
        raise ValueError("Round differs from run plan")
    recheck = quarantine(base, chars)
    if recheck:
        print("rechecking unreadable batches individually", recheck, flush=True)
        review(base, recheck, batch=1, jobs=jobs, kaishu=True, evaluate_all=True)
    for size in (3, 1, 1):
        pending = "".join(
            c for c in chars if not (base / "pi-kaishu" / f"{c}.json").exists()
        )
        print("pending", len(pending), "batch", size, flush=True)
        for i in range(0, len(pending), 60):
            part = pending[i : i + 60]
            res = review(
                base, part, batch=size, jobs=jobs, kaishu=True, evaluate_all=True
            )
            print("audited", len(res), "of", len(part), flush=True)
        if not pending:
            break
    results = review(base, chars, batch=1, jobs=jobs, kaishu=True, evaluate_all=True)
    if set(results) != set(chars):
        raise SystemExit("Incomplete review, rerun to resume")
    write(base / "pi-kaishu" / "batch.json", dict(chars=chars, results=results))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("round", type=Path)
    p.add_argument("-j", type=int, default=4)
    a = p.parse_args()
    run(a.round, a.j)
