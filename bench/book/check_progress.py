"""Show the files completed by an isolated recheck on the existing dashboard."""

from argparse import ArgumentParser
import os
from pathlib import Path
import time

from bench.book.artifacts import file_key
from bench.book.independent import read, save


STAGES = {
    "inspection": "全量重验 · 原墨与中线",
    "screen": "全量重验 · 浏览器",
    "quad": "全量重验 · 四象限",
    "kage-check": "全量重验 · 外部骨架",
    "witnesses": "全量重验 · 规范与逐笔",
}


def follow(destination, progress, stop=None):
    keys = {file_key(k) + ".json": k for k in read(destination / "manifest.json")}
    paths = {stage: progress / ("recheck-" + stage + ".json") for stage in STAGES}
    progress.mkdir(parents=True, exist_ok=True)
    try:
        while not (destination / "comparison.json").is_file():
            for stage, name in STAGES.items():
                folder = destination / stage
                if not folder.is_dir():
                    continue
                completed = set(os.listdir(folder)) & keys.keys()
                pending = [k for filename, k in keys.items() if filename not in completed]
                row = dict(name=name, keys="".join(pending[:8]), batch=True,
                           done=len(completed), total=len(keys))
                save(paths[stage], row)
            logs = list(destination.glob("*.log"))
            if logs and time.time() - max(p.stat().st_mtime for p in logs) > 360:
                raise RuntimeError("复验日志停止更新")
            if stop is None:
                time.sleep(2)
            elif stop.wait(2):
                return
    finally:
        for path in paths.values():
            path.unlink(missing_ok=True)


if __name__ == "__main__":
    cli = ArgumentParser(description=__doc__)
    cli.add_argument("destination", type=Path)
    cli.add_argument("progress", type=Path)
    args = cli.parse_args()
    follow(args.destination, args.progress)
