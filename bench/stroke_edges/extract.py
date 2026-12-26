"""Generate measurement cache. No classifier or segmentation engine is invoked."""

import gzip
import json
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from .corpus import extract, inputs

CACHE = Path("build/stroke-edges-vectors.jsonl.gz")


def generate(snapshot, workers):
    temp = CACHE.with_suffix(".tmp")
    failures = Counter()
    with (
        ProcessPoolExecutor(workers) as pool,
        gzip.open(temp, "wt", compresslevel=1) as file,
    ):
        for i, doc in enumerate(pool.map(extract, inputs(snapshot), chunksize=16), 1):
            file.write(
                json.dumps(
                    doc, ensure_ascii=False, separators=(",", ":"), allow_nan=False
                )
                + "\n"
            )
            failures.update(r["error"] for r in doc.get("strokes", []) if "error" in r)
            if i % 1000 == 0:
                print(i, failures, flush=True)
    print(i, failures, flush=True)
    temp.replace(CACHE)


def documents():
    with gzip.open(CACHE, "rt") as f:
        for line in f:
            yield json.loads(line)
