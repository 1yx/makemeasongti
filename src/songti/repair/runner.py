"""Materialize repair proposals without overwriting or approving the input."""

from __future__ import annotations

import json
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from multiprocessing import get_context
from pathlib import Path

from shapely.errors import GEOSException

from songti.batch import Progress, check_glyph, code_id, select
from songti.files import (
    checksum,
    digest,
    encode,
    filename,
    read,
    verified,
    verify_snapshot,
    write,
    write_bytes,
)
from songti.paths import validate_path
from songti.repair.rules import DEFAULT, PASSES, propose


def engine_id() -> str:
    return code_id(
        "repair",
        "cut/joins/intersecting_stems.py",
        "cut/joins/stepped_caps.py",
        "geometry.py",
        "files.py",
        "paths.py",
        "batch.py",
    )


def parents(source: Path, keys: list[str]) -> dict[str, str | None]:
    """Pin all source files up front, including slots that have no drawing."""
    versions = {}
    for char in keys:
        path = source / "glyphs" / filename(char)
        versions[char] = checksum(path) if path.is_file() else None
    return versions


def revise_one(work) -> tuple[str, dict]:
    root, source, dest, char, methods, count, expected = work
    name = filename(char)
    input_file = source / "glyphs" / name
    if expected is None:
        return char, dict(missing=True)
    raw = verified(input_file, expected)
    parent = json.loads(raw)
    check_glyph(parent, char, count)
    original = read(root / "font-inputs" / name)
    if original["char"] != char:
        raise ValueError(f"Wrong original for {char}")
    for outline in parent["strokes"]:
        validate_path(outline)
    info = dict(parent=expected)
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
    # CSV counts can disagree with the curated order. The input library's
    # sequence determines the required number of stroke slots.
    catalog = read(data / "catalog.json")["characters"]
    counts = {c: len(catalog[c]["sequence"]) for c in keys}
    del catalog
    versions = parents(source, keys)
    code = engine_id()
    dest.mkdir(parents=True)
    progress = Progress(dest, "revise", len(keys))
    names = Counter()
    changes, missing, skipped = [], [], []
    items = ((data, source, dest, c, methods, counts[c], versions[c]) for c in keys)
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
            progress.report(
                index, char, missing=len(missing), modified=len(changes), unavailable=len(skipped)
            )
    if engine_id() != code or verify_snapshot(data) != inputs or parents(source, keys) != versions:
        raise ValueError("Revision code, library or source drawings changed during this run")
    result = dict(
        code=code,
        source=digest(encode(versions)),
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
