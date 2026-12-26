"""Demonstrate independent measurements on the synthetic cross.

This geometry-only example uses no external fonts or reference trajectories.
It cannot issue publication evidence. Try swapping direction while keeping
exactly the same silhouette and observe which measurements can detect it.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from songti.files import filename, read, write
from songti.inspect import independent, resources


def compare(source: Path, drawings: Path) -> dict:
    char = "十"
    name = filename(char)
    with TemporaryDirectory() as tmp:
        reference = Path(tmp)
        # Only the uncut ink and the example's hand-authored order reach the
        # inspector. The training library and its traces are unnecessary.
        write(reference / "font-inputs" / name, read(source / "font-inputs" / name))
        write(reference / "input.json", {char: {"official": None}})
        write(reference / "order-reference.json", {"codes": {char: "12"}})
        resources.configure(reference)
        saved = drawings / "glyphs" / name
        original = independent.inspect(char, saved)
        changed = read(saved)
        changed["medians"][0].reverse()
        negative = reference / "negative.json"
        write(negative, changed)
        reversed_line = independent.inspect(char, negative)
    return {
        key: {k: row[k] for k in ("pixels", "issues")}
        for key, row in (("original", original), ("reversed_first", reversed_line))
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("drawings", type=Path)
    args = parser.parse_args()
    print(json.dumps(compare(args.source, args.drawings), ensure_ascii=False, indent=2))
