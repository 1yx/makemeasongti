"""Reconstruct an edition from its pinned public sources and pen plans.

This checks reproducibility only. No inference, independent inspection, or release
data is needed or produced.
"""

from __future__ import annotations

import csv
import sys
from http.client import HTTPException
from io import BytesIO, StringIO
from pathlib import Path
from urllib.request import urlopen

from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont, TTLibError

from songti.art import assemble
from songti.batch import Progress
from songti.files import checksum, digest, filename, new_directory, read, write


def source_bytes(spec: dict, path: Path | None) -> bytes:
    """Verify the exact bytes before giving them to a CSV or font parser."""
    url, size = spec["url"], spec["bytes"]
    if not isinstance(size, int) or size <= 0:
        raise ValueError(f"Invalid byte count for {url}")
    if path is None:
        if not url.startswith("https://raw.githubusercontent.com/"):
            raise ValueError(f"Expected a public GitHub source: {url}")
        print(f"Downloading {url}", file=sys.stderr)
        try:
            with urlopen(url, timeout=60) as response:
                raw = response.read(size + 1)
        except (OSError, HTTPException) as exc:
            raise ValueError(f"Cannot download {url}: {exc}. Try --files FONT CSV.") from exc
    else:
        with path.open("rb") as stream:
            raw = stream.read(size + 1)
    if len(raw) != size:
        raise ValueError(f"Wrong file size for {path or url}. Expected {size} bytes.")
    actual = digest(raw)
    if actual != spec["sha256"]:
        raise ValueError(
            f"SHA-256 mismatch for {path or url}: expected {spec['sha256']}, got {actual}"
        )
    return raw


def inventory(raw: bytes) -> dict:
    """Preserve the CSV order and compatibility ideographs, without normalization."""
    rows = csv.DictReader(StringIO(raw.decode("utf-8-sig"), newline=""), strict=True)
    table = {}
    try:
        for row in rows:
            char = row["character"]
            filename(char)
            if char in table:
                raise ValueError(f"Duplicate character {char} on CSV line {rows.line_num}")
            count = int(row["stroke_count"])
            if count < 1:
                raise ValueError(f"Invalid stroke count for {char}")
            # The CSV has counts, not stroke codes. Only the pen plans define drawing order.
            table[char] = dict(count=count, official=None)
    except (KeyError, TypeError, csv.Error) as exc:
        raise ValueError(f"Invalid CSV at line {rows.line_num}: {exc}") from exc
    if not table:
        raise ValueError("Empty character list")
    return table


class OutlinePen(BasePen):
    """Emit the exact coordinate spelling and anchor order used by the pen plans."""

    def __init__(self, glyphs, units_per_em: int):
        super().__init__(glyphs)
        self.scale = 1024 / units_per_em
        self.tokens = []

    def _emit(self, command, *points):
        self.tokens.append(command)
        for x, y in points:
            self.tokens.extend((str(round(x * self.scale, 6)), str(round(y * self.scale, 6))))

    def _moveTo(self, point):
        self.start = point
        self._emit("M", point)

    def _lineTo(self, point):
        self._emit("L", point)

    def _qCurveToOne(self, control, end):
        self._emit("Q", control, end)

    def _closePath(self):
        if self._getCurrentPoint() != self.start:
            self._lineTo(self.start)

    def path(self) -> str:
        # A straight closing segment contributes an anchor. Only one final Z.
        return " ".join([*self.tokens, "Z"])


def extract(font: TTFont, table: dict, edition: Path, output: Path, font_sha: str) -> None:
    cmap = font.getBestCmap()
    if not cmap or "glyf" not in font:
        raise ValueError("Expected a TrueType font with a Unicode character map")
    glyphs = font.getGlyphSet()
    units = font["head"].unitsPerEm
    progress = Progress(output, "extract", len(table))
    for i, char in enumerate(table, 1):
        name = filename(char)
        key = cmap.get(ord(char))
        if not key:
            raise ValueError(f"Missing glyph for {char} (U+{ord(char):04X})")
        pen = OutlinePen(glyphs, units)
        glyphs[key].draw(pen)
        path = pen.path()
        plan = read(edition / "plans" / name)
        if plan.get("char") != char or digest(path.encode("utf-8")) != plan.get("ink"):
            raise ValueError(f"Font outline does not match plan for {char} (U+{ord(char):04X})")
        write(output / "font-inputs" / name, dict(char=char, path=path, font_sha256=font_sha))
        progress.report(i, char)
    write(output / "input.json", table)
    progress.path.unlink()


def rebuild(edition: Path, output: Path, files: list[Path] | None, *, inputs_only: bool) -> dict:
    sources = read(edition / "sources.json")
    origin = read(edition / "origin.json")
    font_file, csv_file = files if files is not None else (None, None)
    with new_directory(output) as out:
        table = inventory(source_bytes(sources["csv"], csv_file))
        if len(table) != origin["glyphs"]:
            raise ValueError("The CSV inventory does not match the edition")
        font_bytes = source_bytes(sources["font"], font_file)
        inputs = out / "inputs"
        font_sha = sources["font"]["sha256"]
        try:
            with TTFont(BytesIO(font_bytes)) as font:
                extract(font, table, edition, inputs, font_sha)
        except TTLibError as exc:
            raise ValueError(f"Cannot read TrueType outlines: {exc}") from exc

        result = dict(glyphs=len(table), font=font_sha, csv=sources["csv"]["sha256"])
        if not inputs_only:
            drawings = out / "drawings"
            assembly = assemble(inputs, edition, drawings)
            # Keep elapsed time out of the reproducible files.
            (drawings / "progress.json").unlink()
            graphics = drawings / "graphics.txt"
            with graphics.open("wb") as book:
                for char in table:
                    book.write((drawings / "glyphs" / filename(char)).read_bytes())
            result.update(
                strokes=assembly["strokes"], plans=assembly["plans"], graphics=checksum(graphics)
            )
            if result["strokes"] != origin["strokes"] or result["graphics"] != origin["source"]:
                raise ValueError(
                    "Rebuilt drawings differ from origin.json. Use --inputs-only for edits."
                )
        write(out / "report.json", result)
    return result
