"""Small primitives shared by the batch commands."""

from __future__ import annotations

import hashlib
import math
import sys
from pathlib import Path
from time import monotonic

from songti.files import filename, write


def select(table: dict, chars: str | None) -> list[str]:
    if not table:
        raise ValueError("Empty inventory")
    if chars is None:
        return list(table)
    requested = set(chars)
    if not requested:
        raise ValueError("Empty character selection")
    unknown = requested - table.keys()
    if unknown:
        raise ValueError(f"Outside the input inventory: {''.join(sorted(unknown))}")
    return [c for c in table if c in requested]


def check_glyph(glyph: dict, char: str, count: int) -> None:
    """Validate the interchange format only. Correctness needs a separate audit."""
    filename(char)
    if not isinstance(glyph, dict) or set(glyph) != {"char", "strokes", "medians"}:
        raise ValueError(f"Invalid glyph fields for {char}")
    if (
        glyph["char"] != char
        or not count
        or not all(
            isinstance(glyph[k], list) and len(glyph[k]) == count for k in ("strokes", "medians")
        )
    ):
        raise ValueError(f"Glyph identity or stroke count mismatch: {char}")
    for i, (outline, line) in enumerate(zip(glyph["strokes"], glyph["medians"]), 1):
        if not isinstance(outline, str) or not outline.strip():
            raise ValueError(f"Empty outline: {char} #{i}")
        if (
            not isinstance(line, list)
            or len(line) < 2
            or not all(
                isinstance(p, list)
                and len(p) == 2
                and all(type(x) in (float, int) and math.isfinite(x) for x in p)
                for p in line
            )
        ):
            raise ValueError(f"Invalid median: {char} #{i}")


def code_id(*parts: str) -> str:
    """A change to the relevant code invalidates an interrupted run's cache."""
    package = Path(__file__).parent
    state = hashlib.sha256()
    for name in sorted(parts):
        path = package / name
        files = [path] if path.is_file() else sorted(path.rglob("*"))
        if not files:
            raise FileNotFoundError(path)
        for f in files:
            if f.suffix in {".py", ".mjs", ".html"}:
                state.update(f.relative_to(package).as_posix().encode())
                state.update(hashlib.sha256(f.read_bytes()).digest())
    return state.hexdigest()


class Progress:
    def __init__(self, folder: Path, task: str, total: int):
        self.path = folder / "progress.json"
        self.task = task
        self.total = total
        self.start = monotonic()
        self.last = self.start
        self.report(0)

    def report(self, done: int, char: str = "", **counts: int) -> None:
        now = monotonic()
        if 0 < done < self.total and now - self.last < 3:
            return
        self.last = now
        seconds = round(now - self.start, 2)
        write(
            self.path,
            dict(task=self.task, total=self.total, done=done, seconds=seconds, last=char, **counts),
        )
        print(
            f"{self.task} {done:,}/{self.total:,} {char} ({seconds:.1f}s) {counts}",
            file=sys.stderr,
            flush=True,
        )
