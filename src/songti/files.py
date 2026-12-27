"""Shared on-disk conventions. A code point is an identifier, never a filesystem name."""

from __future__ import annotations

import hashlib
import json
import os
from contextlib import contextmanager
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
from typing import Any, Iterator

JS = Path(__file__).with_name("js")


def filename(char: str) -> str:
    # Unicode-normalizing filesystems can otherwise merge a compatibility ideograph
    # with its unified form. Keep both records, including their original Unicode.
    if not isinstance(char, str) or len(char) != 1 or 0xD800 <= ord(char) <= 0xDFFF:
        raise ValueError(f"Expected one Unicode scalar, got {char!r}")
    return f"{ord(char):x}.json"


def read(path: Path) -> Any:
    return json.loads(path.read_bytes())


def encode(obj: Any) -> bytes:
    return json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode(
        "utf-8"
    )


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def checksum(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verified(path: Path, expected: str) -> bytes:
    data = path.read_bytes()
    if digest(data) != expected:
        raise ValueError(f"Content changed: {path}")
    return data


def write_bytes(path: Path, data: bytes) -> None:
    """Publish a complete single file, keeping any previous version on failure."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temp = Path(stream.name)
        try:
            stream.write(data)
            stream.close()
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


def write(path: Path, obj: Any) -> None:
    write_bytes(path, encode(obj) + b"\n")


@contextmanager
def new_directory(path: Path) -> Iterator[Path]:
    """Stage a complete new directory beside its destination for an atomic rename."""
    if path.exists() or path.is_symlink():
        raise FileExistsError(f"Destination already exists: {path}")
    path.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=path.parent, prefix=f".{path.name}-") as folder:
        stage = Path(folder)
        yield stage
        if path.exists():
            raise FileExistsError(path)
        os.rename(stage, path)


def snapshot(folder: Path) -> str:
    """Record package files, excluding the checksum manifest itself."""
    checks = {
        p.relative_to(folder).as_posix(): checksum(p)
        for p in sorted(folder.rglob("*"))
        if p.is_file() and p != folder / "checksums.json"
    }
    write(folder / "checksums.json", checks)
    return checksum(folder / "checksums.json")


def verify_snapshot(folder: Path) -> str:
    """Reject missing, modified, linked and extra inputs as one coherent data set."""
    manifest = folder / "checksums.json"
    checks = read(manifest)
    if not isinstance(checks, dict) or not checks or manifest.is_symlink():
        raise ValueError(f"Invalid package manifest in {folder}")
    paths = set()
    for p in folder.rglob("*"):
        if p.is_symlink():
            raise ValueError(f"Unexpected symlink: {p}")
        if p.is_file() and p != manifest:
            name = p.relative_to(folder).as_posix()
            if checks.get(name) != checksum(p):
                raise ValueError(f"Unverified input: {p}")
            paths.add(name)
    if paths != checks.keys():
        raise ValueError(f"Missing input: {min(checks.keys() - paths)}")
    return checksum(manifest)
