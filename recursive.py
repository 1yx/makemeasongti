"""Use only earlier, machine-accepted outputs inside the held-out set."""

import argparse
import hashlib
import json
import shutil
from pathlib import Path

from generate import effective_verdict, generate, package, retry


def read(p):
    return json.loads(p.read_text())


def save(p, obj):
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False))
    tmp.replace(p)


def run(chars, out, workers, width):
    out.mkdir(parents=True, exist_ok=True)
    for folder in ("glyphs", "detail"):
        (out / folder).mkdir(exist_ok=True)
    config = dict(chars=chars, width=width)
    if (out / "plan.json").exists():
        assert read(out / "plan.json") == config
    elif list((out / "glyphs").iterdir()):
        raise ValueError("choose a new output directory")
    save(out / "plan.json", config)
    pool = {}
    lineage = {}
    for rnd, start in enumerate(range(0, len(chars), width), 1):
        batch = chars[start : start + width]
        dest = out / f"round{rnd:02d}"
        snapshot = out / f"pool{rnd:02d}.json"
        save(snapshot, pool)
        if not (dest / "done.json").exists():
            if dest.exists():
                dest.rename(
                    dest.with_name(
                        dest.name
                        + ".interrupted."
                        + str(len(list(out.glob("*.interrupted.*"))))
                    )
                )
            print("round", rnd, len(batch), "pool", len(pool), flush=True)
            generate(batch, dest, workers, chars, pool=snapshot)
            for local in (False, True):
                retry(batch, dest, workers, local, chars, snapshot)
            save(dest / "done.json", dict(batch=batch))
        additions = {}
        for k in batch:
            q = dest / "detail" / f"{k}-qa.json"
            if not q.exists():
                lineage[k] = dict(round=rnd, parents=[], failed=True)
                continue
            qa = read(q)
            v = effective_verdict(k, qa)
            d = read(dest / "detail" / f"{k}.json")
            parents = sorted({m["char"] for m in d["matches"] if m["char"] in chars})
            if not set(parents) <= pool.keys():
                raise ValueError("invalid donor " + k)
            depth = 1 + max((pool[x]["depth"] for x in parents), default=0)
            for name in [
                f"glyphs/{k}.json",
                f"detail/{k}.json",
                f"detail/{k}-check.json",
                f"detail/{k}-qa.json",
            ]:
                shutil.copyfile(dest / name, out / name)
            record = dict(
                round=rnd,
                parents=parents,
                depth=depth,
                sha256=hashlib.sha256(
                    (out / "glyphs" / f"{k}.json").read_bytes()
                ).hexdigest(),
            )
            lineage[k] = record
            if (
                v["verdict"] == "machine_pass"
                and not v["blocking"]
                and not qa["ownership_checks"]
            ):
                additions[k] = record
        pool.update(additions)
        save(out / "lineage.json", lineage)
        save(out / "pool.json", pool)
        print("added", len(additions), "cumulative", len(pool), flush=True)
    package(chars, out, lineage)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", required=True)
    parser.add_argument("-j", type=int, default=6)
    parser.add_argument("--width", type=int, default=500)
    args = parser.parse_args()
    if not args.out.isidentifier() or not 1 <= args.j <= 8 or args.width < 1:
        parser.error("invalid arguments")
    cs = "".join(
        k
        for k, v in read(Path("data/catalog.json"))["characters"].items()
        if v["tier"] == 1
    )
    assert len(cs) == 3500
    run(cs, Path("build") / args.out, args.j, args.width)
