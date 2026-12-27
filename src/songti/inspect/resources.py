"""Independent input context scoped to one inspection worker."""

from pathlib import Path

import cv2

from songti.files import read

_root: Path | None = None


def configure(folder: Path) -> None:
    global _root
    if _root is not None:
        raise RuntimeError("Create a new worker for each reference set")
    _root = folder.resolve()
    cv2.setNumThreads(1)


def root() -> Path:
    if _root is None:
        raise RuntimeError("Reference set not configured")
    return _root


def source(name: str | Path):
    return read(root() / name)
