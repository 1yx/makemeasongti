"""Generate candidates. This module has no access to an edition or its verdicts."""

from __future__ import annotations

import atexit
import json
import multiprocessing as mp
import subprocess
from concurrent.futures import ProcessPoolExecutor
from functools import cache
from pathlib import Path

from songti.batch import Progress, check_glyph, code_id, select
from songti.files import (
    JS,
    checksum,
    digest,
    encode,
    filename,
    read,
    verify_snapshot,
    write,
    write_bytes,
)
from songti.worklog import dispatch


class Fitter:
    """One streaming median worker per Python process, shared across characters."""

    def __init__(self):
        self.process = subprocess.Popen(
            ["node", JS / "fit-worker.mjs"], stdin=subprocess.PIPE, stdout=subprocess.PIPE
        )
        atexit.register(self.close)

    def close(self):
        self.process.stdin.close()
        self.process.wait()
        self.process.stdout.close()
        atexit.unregister(self.close)

    def fit(self, ink: str, names: list[str], draft: dict) -> dict:
        self.process.stdin.write(encode(dict(ink=ink, names=names, draft=draft)) + b"\n")
        self.process.stdin.flush()
        output = self.process.stdout.readline()
        if not output:
            raise RuntimeError("Median worker terminated unexpectedly")
        result = json.loads(output)
        if "error" in result:
            if result.get("kind") in {"ReferenceError", "SyntaxError", "TypeError"}:
                raise RuntimeError(f"Median worker error: {result['error']}")
            raise ValueError(result["error"])
        return result


@cache
def fitter() -> Fitter:
    return Fitter()


STRATEGIES = ("fast", "wide", "deep", "adaptive")


def project_once(char: str, strategy: str) -> tuple[dict, dict]:
    """Fit one layout with zero, several, or exhaustive alternative searches."""
    from songti.cut.joins.shared_serifs import share_serifs, split_turns
    from songti.cut.library import active_library
    from songti.cut.roles import align_roles
    from songti.cut.split import project
    from songti.paths import validate_path

    lib = active_library()
    names = [s[0] for s in lib.sequences[char]]
    draft, trace = project(char, strategy)
    if char in trace["donors"]:
        raise RuntimeError(f"Self-donation: {char}")
    ink = lib.ink(char)
    fit = fitter().fit(ink.path, names, draft)
    glyph = fit.pop("glyph")
    check_glyph(glyph, char, len(names))
    for path in glyph["strokes"]:
        validate_path(path)
    # Slot numbers in the fitting log refer to the pre-alignment drawing.
    if turns := split_turns(names, glyph["strokes"], trace["unresolved"]):
        trace["split_turns"] = turns
    swaps = align_roles(
        lib.structures[char],
        lib.catalog["models"][char]["glyph"],
        glyph["strokes"],
        glyph["medians"],
    )
    # End contacts need the restored Béziers and the final stroke roles.
    if pairs := share_serifs(names, glyph["strokes"], glyph["medians"], ink.shape):
        trace["shared_serifs"] = pairs
        check_glyph(glyph, char, len(names))
        for pair in pairs:
            for slot in pair:
                validate_path(glyph["strokes"][slot - 1])
    return glyph, dict(trace, **fit, swaps=swaps, search=strategy)


def infer_one(char: str, strategy: str) -> tuple[dict, dict]:
    """Escalate cost from the current search only, never from an audit verdict.

    Reserve graph search for a missing draft or a bend that may have been
    split into a false horizontal ending and a truncated turning stroke.
    A low search cost says nothing about the independent acceptance decision.
    """
    from songti.cut.retrieval.trials import search_scope

    with search_scope(char):
        return _search(char, strategy)


def _search(char: str, strategy: str) -> tuple[dict, dict]:
    from shapely.errors import GEOSException

    if strategy != "adaptive":
        return project_once(char, strategy)
    best = None
    attempts = []
    for mode in ("fast", "wide", "deep"):
        retry_turn = mode == "deep" and best is not None
        if retry_turn and not best[2].get("split_turns"):
            break
        try:
            drawing, trace = project_once(char, mode)
        except (ValueError, GEOSException) as exc:
            attempts.append(dict(search=mode, error=str(exc)))
            continue
        score = len(trace["unresolved"]), len(trace["fallback"])
        attempts.append(dict(search=mode, unresolved=score[0], fallback=score[1]))
        if turns := trace.get("split_turns"):
            attempts[-1]["split_turns"] = turns
        # Replace the whole layout only when the retry resolves all cuts.
        if retry_turn and score[0]:
            break
        if best is None or score < best[0]:
            best = score, drawing, trace
        if not score[0]:
            break
    if best is None:
        raise ValueError(f"All projections failed: {attempts}")
    _, drawing, trace = best
    return drawing, dict(trace, attempts=attempts)


def generate(char: str, dest: Path, strategy: str) -> tuple[str, dict]:
    from shapely.errors import GEOSException

    try:
        glyph, trace = infer_one(char, strategy)
        payload = encode(glyph) + b"\n"
        write_bytes(dest / "glyphs" / filename(char), payload)
        row = dict(sha256=digest(payload), **trace)
    except (ValueError, GEOSException) as exc:
        # Only anticipated search failures belong in the queue. Let programming
        # errors abort the batch so a broken implementation is never hidden.
        row = dict(error=f"{type(exc).__name__}: {exc}")
    write(dest / "search" / filename(char), row)
    return char, row


def engine_id() -> str:
    """Fingerprint just the code used to produce new drawings."""
    return code_id(
        "infer.py", "worklog.py", "batch.py", "cut", "js", "geometry.py", "files.py", "paths.py"
    )


def resume(dest: Path, setup: dict) -> dict:
    """Reuse only complete writes from the exact same run.

    The drawing is written before its trace. A process killed between the two
    leaves an unpaired file. Quarantine it by content hash before retrying so
    even a failed retry cannot leave a stale drawing visible to the inspector.
    """
    manifest = dest / "run.json"
    if not dest.exists():
        dest.mkdir(parents=True)
        write(manifest, setup)
        return {}
    if not manifest.is_file() or read(manifest) != setup:
        raise ValueError("Incompatible output folder. Use a new destination.")
    records = {}
    for char in setup["characters"]:
        trace = dest / "search" / filename(char)
        glyph = dest / "glyphs" / filename(char)
        if not glyph.is_file():
            continue
        actual = checksum(glyph)
        row = read(trace) if trace.is_file() else {}
        if "error" not in row and row.get("sha256") == actual:
            records[char] = row
            continue
        backup = dest / "unpaired" / actual / filename(char)
        backup.parent.mkdir(parents=True, exist_ok=True)
        if backup.exists() and checksum(backup) != actual:
            raise ValueError(f"Unpaired backup has changed: {backup}")
        glyph.replace(backup)
    return records


def infer(data: Path, dest: Path, *, chars: str | None, jobs: int, strategy: str) -> dict:
    from songti.cut.library import configure

    if strategy not in STRATEGIES or jobs < 1:
        raise ValueError("Invalid strategy or worker count")
    inputs = verify_snapshot(data)
    keys = select(read(data / "input.json"), chars)
    setup = dict(strategy=strategy, code=engine_id(), inputs=inputs, characters="".join(keys))
    records = resume(dest, setup)
    progress = Progress(dest, "infer", len(keys))
    pending = [c for c in keys if c not in records]
    failed = {}
    if pending:
        with ProcessPoolExecutor(
            max_workers=min(jobs, len(pending)),
            mp_context=mp.get_context("spawn"),
            initializer=configure,
            initargs=(data,),
        ) as pool:

            def submit(char):
                return pool.submit(generate, char, dest, strategy)

            last = ""

            def report():
                # A fast second completion can be rate-limited just before
                # a long job. Flush the count during the next idle interval.
                if records:
                    progress.report(len(records), last, missing=len(failed))

            for c, row in dispatch(pending, jobs, submit, dest, on_idle=report):
                last = c
                records[c] = row
                if "error" in row:
                    failed[c] = row["error"]
                report()
    else:
        progress.report(len(keys))
    if engine_id() != setup["code"] or verify_snapshot(data) != inputs:
        raise ValueError("Inference implementation or input library changed during this run")
    report = dict(
        total=len(keys),
        drafts=len(keys) - len(failed),
        with_search_warnings=sum(bool(r.get("unresolved")) for r in records.values()),
        missing={c: failed[c] for c in keys if c in failed},
    )
    write(dest / "summary.json", report)
    return report
