"""Materialize repair proposals without overwriting or approving the input."""

from __future__ import annotations

import json
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context
from pathlib import Path

from shapely.errors import GEOSException

from songti.batch import Progress, check_glyph, select
from songti.files import digest, encode, filename, read, verify_snapshot, write, write_bytes
from songti.paths import validate_path
from songti.repair.rules import DEFAULT, PASSES, propose


def revise_one(work) -> tuple[str, dict]:
    root, source, dest, char, methods = work
    name = filename(char)
    input_file = source / "glyphs" / name
    if not input_file.is_file():
        return char, dict(missing=True)
    raw = input_file.read_bytes()
    parent = json.loads(raw)
    count = len(parent["strokes"])
    check_glyph(parent, char, count)
    original = read(root / "font-inputs" / name)
    if original["char"] != char:
        raise ValueError(f"Wrong original for {char}")
    for outline in parent["strokes"]:
        validate_path(outline)
    info = dict(parent=digest(raw))
    try:
        drawing, proposals = propose(parent, original["path"], methods)
        check_glyph(drawing, char, count)
        if drawing != parent:
            for outline in drawing["strokes"]:
                validate_path(outline)
            raw = encode(drawing) + b"\n"
            info["changes"] = proposals
    except (GEOSException, ValueError) as exc:
        # A failed proposal has no authority over the existing draft.
        info["error"] = str(exc)
    write_bytes(dest / "glyphs" / name, raw)
    info["sha256"] = digest(raw)
    return char, info


def revise(
    data: Path,
    source: Path,
    dest: Path,
    *,
    jobs: int,
    chars: str | None = None,
    passes: str = DEFAULT,
) -> dict:
    methods = passes.split(",")
    if jobs < 1 or len(set(methods)) != len(methods) or set(methods) - PASSES.keys():
        raise ValueError(f"Use a positive job count and distinct passes from {list(PASSES)}")
    inputs = verify_snapshot(data)
    keys = select(read(data / "input.json"), chars)
    if not (source / "glyphs").is_dir():
        raise FileNotFoundError(source / "glyphs")
    dest.mkdir(parents=True)
    progress = Progress(dest, "revise", len(keys))
    names = Counter()
    changes, missing, skipped = [], [], []
    items = ((data, source, dest, c, methods) for c in keys)
    with ProcessPoolExecutor(
        max_workers=min(len(keys), jobs), mp_context=get_context("spawn")
    ) as pool:
        for index, (char, info) in enumerate(pool.map(revise_one, items, chunksize=8), 1):
            if info.get("missing"):
                missing.append(char)
            if "error" in info:
                skipped.append(char)
            if info.get("changes"):
                changes.append(char)
                names.update(event["method"] for event in info["changes"])
            write(dest / "edits" / filename(char), info)
            progress.report(index, char, missing=len(missing), modified=len(changes))
    result = dict(
        total=len(keys),
        modified=len(changes),
        characters="".join(changes),
        missing="".join(missing),
        unavailable="".join(skipped),
        counts=dict(names),
        passes=methods,
        inputs=inputs,
    )
    write(dest / "summary.json", result)
    return result
