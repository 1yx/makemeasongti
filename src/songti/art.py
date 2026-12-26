"""Lossless pen plans anchored to the contours of an actual font.

The plans are editable source drawings. They carry no review result and are
never read by the inference engine. Medians and stroke order are authored data.
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from pathlib import Path

from songti.batch import Progress, check_glyph, select
from songti.files import checksum, digest, encode, filename, new_directory, read, write
from songti.paths import NUMBER, commands, validate_path

PAIR = re.compile(rf"(?<!\S)({NUMBER}) ({NUMBER})(?!\S)", re.ASCII)
ANCHOR = re.compile(r"(?<!\S)@([0-9]+)(c?)(?!\S)")
SCHEMA = "songti/pen-plan-1"


def compact(values: tuple[str, str]) -> str:
    """Preserve the integer spelling used by some SVG exporters."""
    return " ".join(v.removesuffix(".0") for v in values)


@dataclass(frozen=True)
class Font:
    """The coordinate pairs in source order, including off-curve controls."""

    points: tuple[tuple[str, str], ...]
    sha256: str

    @classmethod
    def parse(cls, path: str) -> Font:
        points = tuple(
            (args[i], args[i + 1]) for _, args in commands(path) for i in range(0, len(args), 2)
        )
        return cls(points, digest(path.encode("utf-8")))

    def names(self) -> dict[str, str]:
        names = {}
        for i, pair in enumerate(self.points):
            names.setdefault(" ".join(pair), f"@{i}")
        for i, pair in enumerate(self.points):
            names.setdefault(compact(pair), f"@{i}c")
        return names

    def expand(self, drawing: str) -> str:
        def point(match):
            index = int(match[1])
            if index >= len(self.points):
                raise ValueError(f"Unknown font anchor: {match[0]}")
            coords = self.points[index]
            return compact(coords) if match[2] else " ".join(coords)

        path = ANCHOR.sub(point, drawing)
        validate_path(path)
        return path


def transcribe_glyph(ink: str, glyph: dict) -> dict:
    char = glyph["char"]
    check_glyph(glyph, char, len(glyph["strokes"]))
    font = Font.parse(ink)
    names = font.names()
    pens = []
    for outline, track in zip(glyph["strokes"], glyph["medians"], strict=True):
        validate_path(outline)
        boundary = PAIR.sub(lambda m: names.get(m[0], m[0]), outline)
        pens.append(dict(boundary=boundary, track=track))
    return dict(schema=SCHEMA, char=char, ink=font.sha256, pens=pens)


def draw(ink: str, plan: dict) -> dict:
    """Build an arbitrary drawing, including all explicit seam and curve edits."""
    font = Font.parse(ink)
    if set(plan) != {"schema", "char", "ink", "pens"} or plan["schema"] != SCHEMA:
        raise ValueError("Invalid pen-plan schema")
    if plan["ink"] != font.sha256:
        raise ValueError("Original contour changed. Rebase the drawing on the new font.")
    strokes, lines = [], []
    for pen in plan["pens"]:
        if set(pen) != {"boundary", "track"}:
            raise ValueError("Expected an outline boundary and a pen track")
        strokes.append(font.expand(pen["boundary"]))
        lines.append(pen["track"])
    glyph = dict(char=plan["char"], strokes=strokes, medians=lines)
    check_glyph(glyph, plan["char"], len(strokes))
    return glyph


def original(data: Path, char: str) -> str:
    record = read(data / "font-inputs" / filename(char))
    if record["char"] != char:
        raise ValueError(f"Mislabeled source: {char}")
    return record["path"]


def transcribe(data: Path, graphics: Path, dest: Path) -> dict:
    """Convert a volume, check every round trip and keep the two inputs separate."""
    inventory = read(data / "input.json")
    seen = set()
    anchors = coordinates = strokes = 0
    with new_directory(dest) as out, graphics.open("rb") as rows:
        progress = Progress(out, "transcribe", len(inventory))
        for raw in rows:
            glyph = json.loads(raw)
            char = glyph["char"]
            if char in seen or char not in inventory:
                raise ValueError(f"Duplicate or out-of-scope drawing: {char}")
            seen.add(char)
            ink = original(data, char)
            plan = transcribe_glyph(ink, glyph)
            if encode(draw(ink, plan)) != encode(glyph):
                raise ValueError(f"Lossy pen-plan conversion: {char}")
            anchors += sum(p["boundary"].count("@") for p in plan["pens"])
            coordinates += sum(len(PAIR.findall(s)) for s in glyph["strokes"])
            strokes += len(plan["pens"])
            write(out / "plans" / filename(char), plan)
            progress.report(len(seen), char)
        if seen != inventory.keys():
            raise ValueError(f"Missing {len(inventory) - len(seen)} drawings")
        summary = dict(
            source=checksum(graphics),
            glyphs=len(seen),
            strokes=strokes,
            anchors=anchors,
            coordinates=coordinates,
        )
        write(out / "origin.json", summary)
    return summary


def assemble(data: Path, plans: Path, dest: Path, *, chars: str | None = None) -> dict:
    """Read only original ink, the inventory and editable pen plans."""
    keys = select(read(data / "input.json"), chars)
    chain = hashlib.sha256()
    strokes = 0
    with new_directory(dest) as out:
        progress = Progress(out, "assemble", len(keys))
        for i, char in enumerate(keys, 1):
            name = filename(char)
            plan = (plans / "plans" / name).read_bytes()
            chain.update(hashlib.sha256(plan).digest())
            glyph = draw(original(data, char), json.loads(plan))
            if glyph["char"] != char:
                raise ValueError(f"Mislabeled drawing: {char}")
            strokes += len(glyph["strokes"])
            write(out / "glyphs" / name, glyph)
            progress.report(i, char)
        summary = dict(mode="assembly", plans=chain.hexdigest(), glyphs=len(keys), strokes=strokes)
        write(out / "summary.json", summary)
    return summary
