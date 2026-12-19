"""GSC1 split ablation. Keep IDS boxes, remove component keys and direct-slot preference."""

import argparse
import json
import os
import subprocess
import sys
import time
import traceback
from pathlib import Path


def worker(batch, order, strict=False):
    sys.path.insert(0, str(Path("engine").resolve()))
    import split

    for k in batch:
        start = time.perf_counter()
        cpu = time.process_time()
        try:
            split.project(k, order_only=order, strict=strict)
        except Exception:  # noqa: BLE001 - keep the full denominator, like split.project CLI
            traceback.print_exc()
            print(k, "FAILED", flush=True)
        print(
            "seconds",
            k,
            time.perf_counter() - start,
            time.process_time() - cpu,
            flush=True,
        )


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("bank", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("-j", type=int, default=5)
    mode = p.add_mutually_exclusive_group()
    mode.add_argument("--component", action="store_true")
    mode.add_argument("--strict", action="store_true", help="direct IDS and five-axis match only, then stroke order")
    p.add_argument("--batch")
    p.add_argument("--subset", default="")
    args = p.parse_args()
    if args.batch:
        worker(args.batch, not args.component, args.strict)
    else:
        cs = "".join(
            k
            for k, v in json.loads(Path("data/catalog.json").read_text())[
                "characters"
            ].items()
            if v["tier"] == 1
        )
        assert len(cs) == 3500
        if not 1 <= args.j <= 8 or set(args.subset) - set(cs):
            p.error("expected 1-8 workers and Tier 1 characters")
        if not (args.bank / "outline-bank.npz").exists():
            from subprocess import run

            args.bank.mkdir(parents=True, exist_ok=True)
            run(
                [
                    sys.executable,
                    "engine/shape_guard.py",
                    str(args.bank / "stroke-bank.npz"),
                    "",
                ],
                check=True,
            )
            run(
                [
                    sys.executable,
                    "engine/outline_bank.py",
                    str(args.bank / "outline-bank.npz"),
                    "",
                    cs,
                    "",
                ],
                check=True,
            )
        for sub in ("detail", "glyphs"):
            (args.out / sub).mkdir(parents=True)
        env = dict(
            os.environ,
            TARGETS="",
            ACTIVE_TARGETS=cs,
            OUTPUT=str(args.out),
            SHAPE_BANK=str(args.bank / "stroke-bank.npz"),
            OUTLINE_BANK=str(args.bank / "outline-bank.npz"),
            PROMOTED_POOL="",
            LOCAL_RETRY="",
            RETRY_FROM="",
            PYTHONPATH=".",
        )
        jobs = []
        for i in range(args.j):
            batch = (args.subset or cs)[i :: args.j]
            if batch:
                with (args.out / f"split-{i}.log").open("w") as log:
                    jobs.append(
                        subprocess.Popen(
                            [sys.executable, *sys.argv, "--batch", batch],
                            stdout=log,
                            stderr=log,
                            env=env,
                        )
                    )
        codes = [job.wait() for job in jobs]
        sys.exit(any(codes))
