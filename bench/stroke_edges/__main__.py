"""Rebuild the 4428 study and the linked 4426 explorer."""

import argparse
from pathlib import Path

from bench.horizontal_edges import DEST, archive
from bench.horizontal_edges import generate as generate_horizontal
from engine.admission import read

from .extract import generate
from .publish import SITE, publish


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--workers", type=int, default=5)
    args = parser.parse_args()
    snapshot = Path("build/dual_current").resolve(strict=True)
    idx = DEST / "index.json"
    if (
        not idx.is_file()
        or not (DEST / "bridges.json").is_file()
        or read(idx)["snapshot"] != snapshot.name
    ):
        generate_horizontal(archive(snapshot), snapshot.name)
    generate(snapshot, args.workers)
    publish(snapshot)
    link = DEST.parent / "stroke-edges"
    if not link.exists():
        link.symlink_to(SITE.resolve(), target_is_directory=True)


if __name__ == "__main__":
    main()
