"""Avoid repeated layout work during a single adaptive search.

The same component placement is used by several local donor substitutions.
A wide or deep retry may also revisit an entire earlier layout. Cache these
two values separately, preserving any sampling event and isolating edits.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from copy import deepcopy
from dataclasses import dataclass, field

from songti.cut.retrieval.islands import region_ink
from songti.cut.retrieval.transfer import lookup, spatial_sample, strict_operands


@dataclass
class _Trials:
    char: str
    layouts: dict = field(default_factory=dict)
    blocks: dict = field(default_factory=dict)


_trials: ContextVar[_Trials | None] = ContextVar("current_trials", default=None)


@contextmanager
def search_scope(char: str) -> Iterator[None]:
    """Never keep a layout across glyphs, input snapshots or failed calls."""
    token = _trials.set(_Trials(char))
    try:
        yield
    finally:
        _trials.reset(token)


def _remember(char: str, compute: Callable, *, block_mode=None):
    trials = _trials.get()
    # Native anchors and explicitly restricted donors each constitute new
    # inputs. They are rare, and do not share results with ordinary layouts.
    if (
        trials is None
        or trials.char != char
        or strict_operands.get()
        or region_ink.get() is not None
    ):
        return compute()
    store = trials.layouts if block_mode is None else trials.blocks
    sampling = spatial_sample.get()
    key = (lookup.get(), block_mode, sampling)
    if key in store:
        value, sampled = store[key]
        if sampled and sampling == "track":
            spatial_sample.set("sampled")
        return deepcopy(value)
    result = compute()
    # No second search follows a clean ordinary layout.
    if block_mode is not None or not result[2]["passed"]:
        store[key] = (deepcopy(result), spatial_sample.get() == "sampled")
    return result


def layout(char: str, compute: Callable):
    return _remember(char, compute)


def blocks(char: str, mode, compute: Callable):
    return _remember(char, compute, block_mode=mode)
