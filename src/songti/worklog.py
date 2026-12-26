"""Dispatch one glyph per worker and expose local timings without changing drawings."""

from __future__ import annotations

from collections.abc import Callable, Iterable, Iterator
from concurrent.futures import FIRST_COMPLETED, Future, wait
from pathlib import Path
from time import monotonic

from songti.files import encode, write

INTERVAL = 2.0


def dispatch(
    chars: Iterable[str],
    capacity: int,
    submit: Callable[[str], Future],
    dest: Path,
    *,
    on_idle: Callable[[], None] | None = None,
) -> Iterator[tuple[str, dict]]:
    """Keep at most one outstanding job per slot, even on a slow final glyph.

    Times cover dispatch to collection, including any process startup. They
    are purely observational. Neither resume nor inspection reads this log.
    """
    if capacity < 1:
        raise ValueError("At least one slot is required")
    pending = iter(chars)
    current = dest / "active.json"
    inflight: dict[Future, tuple[str, float]] = {}
    snapshot = None

    def refill():
        while len(inflight) < capacity:
            char = next(pending, None)
            if char is None:
                return
            start = monotonic()
            inflight[submit(char)] = (char, start)

    try:
        with (dest / "timings.jsonl").open("ab") as log:
            refill()
            while inflight:
                now = monotonic()
                if snapshot is None or now - snapshot >= INTERVAL:
                    active = [
                        dict(char=char, seconds=round(now - start, 1))
                        for char, start in inflight.values()
                    ]
                    write(current, dict(active=active))
                    snapshot = now
                finished, _ = wait(inflight, timeout=INTERVAL, return_when=FIRST_COMPLETED)
                if not finished and on_idle is not None:
                    on_idle()
                for job in finished:
                    char, start = inflight.pop(job)
                    key, row = job.result()
                    if key != char:
                        raise RuntimeError(f"Worker returned {key} for {char}")
                    record = dict(
                        char=char,
                        seconds=round(monotonic() - start, 3),
                        search=row.get("search"),
                        missing="error" in row,
                    )
                    log.write(encode(record) + b"\n")
                    log.flush()
                    yield char, row
                refill()
    finally:
        for job in inflight:
            job.cancel()
        write(current, dict(active=[]))
