"""Process-local, immutable inputs for the transfer search.

Each worker handles several glyphs from one snapshot. The index contains every
contiguous donor span with usable measurements, keyed either by all its metadata
or by the actual stroke labels. No target-specific rules are stored here.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

import cv2 as cv

from songti.cut.projection import Ink
from songti.cut.retrieval.order_index import OperandPositions, SpanIndex
from songti.files import filename, read


class Skeletons:
    """Load only the component layout needed by the current search."""

    def __init__(self, folder: Path):
        self.folder = folder

    @lru_cache(maxsize=64)
    def __getitem__(self, char: str) -> list[dict]:
        row = read(self.folder / filename(char))
        if row["char"] != char:
            raise ValueError(f"Unexpected skeleton identifier for {char}")
        return row["strokes"]


class Library:
    def __init__(self, data: Path):
        # Delay heavy models until a worker is actually asked to infer a draft.
        from songti.cut.features.outline_gate import OutlineGate
        from songti.cut.features.shape_guard import load_bank

        self.data = data
        self.templates = read(data / "templates/index.json")
        self.outline = OutlineGate(data / "outline-bank.npz", "", self.templates)
        self.banks = load_bank(data / "stroke-bank.npz")
        self.catalog = read(data / "catalog.json")
        self.structures = Skeletons(data / "structures")
        self.positions = OperandPositions(self.catalog)
        self.sequences = {
            c: [tuple(s) for s in item["sequence"]]
            for c, item in self.catalog["characters"].items()
        }
        donors = {c: self._row(c) for c in self.templates}
        self.sources = SpanIndex(donors)
        self.patterns = SpanIndex(
            {c: tuple(s[0] if s else None for s in row) for c, row in donors.items()}
        )
        self.trends = {
            (c, int(i)): label
            for c, row in self.templates.items()
            for i, label in row["trends"].items()
        }

    @lru_cache(maxsize=2)
    def ink(self, char: str) -> Ink:
        """Reuse the same original outline across retries without retaining the corpus."""
        return Ink.load(self.data / "font-inputs", char)

    def _row(self, char: str) -> tuple:
        """A missing measurement divides a donor into disjoint runs."""
        sequence = self.sequences[char]
        vectors = self.outline.vectors[char]
        if len(sequence) != len(vectors):
            raise ValueError(f"Template length mismatch: {char}")
        return tuple(s if v else None for s, v in zip(sequence, vectors, strict=True))


_library: Library | None = None


def configure(data: Path) -> None:
    """Initialize once. Memoized geometry must never leak into a second corpus."""
    global _library
    if _library is not None:
        raise RuntimeError("Use a new worker for a new library")
    cv.setNumThreads(1)
    _library = Library(data)


def active_library() -> Library:
    if _library is None:
        raise RuntimeError("Call configure() inside the inference worker first")
    return _library
