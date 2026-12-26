"""Apply the last two sets of repair heuristics to a copy of a complete edition.

This command produces a review queue, never an acceptance badge. It has no
access to source jobs, decisions or the independent audit for individual pens.
"""
import argparse
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from hashlib import sha256
import json
from pathlib import Path

from bench.book.review_branch import rebuild as branch
from bench.book.review_more_joins import rebuild as shoulder
from bench.book.independent import read, save


def observations(pair):
    root, line = pair
    g = json.loads(line)
    key = g["char"]
    raw = read(root / "data/font-inputs" / f"{ord(key):x}.json")["path"]
    events = []
    for method in (branch, shoulder):
        other, operations = method(g, raw)
        if g != other:
            events.extend(item["kind"] for item in operations if item["kind"] != "复原文津字形")
    return key, len(g["medians"]), events


def measure(book, edition, output, jobs):
    folder = book / "editions" / edition
    graphics = folder / "graphics.txt"
    sha = sha256(graphics.read_bytes()).hexdigest()
    counts, flags = Counter(), {}
    with (graphics.open(encoding="utf-8") as f, ProcessPoolExecutor(max_workers=jobs) as pool):
        for k, length, events in pool.map(observations, ((book, line) for line in f), chunksize=20):
            counts["characters"] += 1
            counts["pens"] += length
            if events:
                flags[k] = events
            if counts["characters"] % 1000 == 0:
                print(counts, len(flags), flush=True)
    if sha256(graphics.read_bytes()).hexdigest() != sha:
        raise RuntimeError("核对期间成稿发生变化")
    save(output, dict(edition=edition, file_sha256=sha, scanned=counts, remaining=flags))
    print(counts, len(flags), Counter(e for items in flags.values() for e in items))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("book", type=Path)
    parser.add_argument("edition")
    parser.add_argument("output", type=Path)
    parser.add_argument("-j", type=int, default=2)
    args = parser.parse_args()
    measure(args.book, args.edition, args.output, args.j)
