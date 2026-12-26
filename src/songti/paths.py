"""The interchange dialect uses explicit absolute SVG commands, in font units."""

from __future__ import annotations

import math
import re
from collections.abc import Iterator

ARITY = {"M": 2, "L": 2, "Q": 4, "C": 6, "Z": 0}
NUMBER = r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?"
_numeric = re.compile(NUMBER, re.ASCII)


def commands(path: str) -> Iterator[tuple[str, tuple[str, ...]]]:
    """Check every token, preserving the original decimal strings.

    An M begins a contour and may close the preceding filled subpath implicitly.
    Repeated commands must be written out to avoid parser-specific shortcuts.
    """
    items = iter(path.split())
    started = False
    drawn = False
    for op in items:
        # SVG permits closing an already closed current subpath.
        if op == "Z" and drawn and not started:
            yield op, ()
            continue
        if op not in ARITY or (op != "M" and not started):
            raise ValueError(f"Invalid SVG command {op!r}")
        if op in {"M", "Z"} and started and not drawn:
            raise ValueError("Empty contour")
        if op == "M":
            started, drawn = True, False
        elif op == "Z":
            started = False
        else:
            drawn = True
        values = tuple(next(items, "") for _ in range(ARITY[op]))
        if any(not _numeric.fullmatch(x) or not math.isfinite(float(x)) for x in values):
            raise ValueError(f"Invalid or missing coordinate after {op}")
        yield op, values
    if not drawn:
        raise ValueError("Incomplete path")


def validate_path(path: str) -> None:
    for _ in commands(path):
        pass
