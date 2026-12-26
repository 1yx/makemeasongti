"""One command to verify, publish and activate an incremental dual-bank release."""

import argparse
import fcntl
import json
from datetime import datetime
from pathlib import Path

from incremental import activate, publish


def admit(
    candidates, chars="", *, replace=False, current=Path("build/dual_current"), out=None
):
    if not current.is_symlink() or not current.is_dir():
        raise ValueError("找不到当前正式快照")
    with (current.parent / ".dual-admission.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        source = current.resolve(strict=True)
        if out is None:
            out = current.parent / datetime.now().strftime(
                "dual_release_%Y%m%d_%H%M%S_%f"
            )
        summary = publish(source, candidates, out, chars, direct=True, replace=replace)
        activate(out, current)
        return dict(summary, source=str(source), current=str(current.resolve()))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument(
        "candidates", type=Path, nargs="+", help="包含 glyphs 和 detail 的候选目录"
    )
    cli.add_argument(
        "--chars", default="", help="仅处理指定字，默认扫描目录中待复核的通过稿"
    )
    cli.add_argument(
        "--replace", action="store_true", help="允许替换字表中已通过的正式成稿，保留固定来源模板"
    )
    cli.add_argument("--current", type=Path, default=Path("build/dual_current"))
    cli.add_argument("--out", type=Path)
    print(json.dumps(admit(**vars(cli.parse_args())), ensure_ascii=False, indent=2))
