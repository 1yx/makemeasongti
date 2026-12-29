"""Turn ordered point drawings into the public SVG-only glyph format."""

from __future__ import annotations

import json
from itertools import pairwise
from multiprocessing import Pool
from pathlib import Path

from shapely.geometry import LineString, Point

from songti.batch import Progress
from songti.centerline import fit_centerline
from songti.centerline_records import load_source
from songti.files import checksum, encode, filename, new_directory, write
from songti.geometry import parse, shape
from songti.paths import validate_path


def _bow(ink, chord, gap):
    """Bend a source chord slightly inward where it clips a concave ink edge."""
    a, b = (complex(x, y) for x, y in chord.coords)
    t = chord.project(gap.interpolate(0.5, normalized=True), normalized=True)
    # Place the quadratic midpoint near the missing ink. At t=.5 the
    # weights of start, control and end are 1/4, 1/2 and 1/4.
    along = max(0.1, min(0.9, 2 * t - 0.5))
    normal = (b - a) * 1j / abs(b - a)
    center = a + t * (b - a)
    options = []
    for offset in (-0.9, 0.9):
        p = center + normal * offset
        probe = Point(p.real, p.imag)
        if ink.contains(probe):
            options.append((ink.boundary.distance(probe), offset))
    if not options:
        return None
    control = a + along * (b - a) + 2 * max(options)[1] * normal
    return round(control.real, 4), round(control.imag, 4)


def fit_stroke(outline: str, points: list) -> tuple[str, int]:
    """Fit in writing order, keeping original points and outline untouched."""
    validate_path(outline)
    ink = shape(parse(outline))
    if ink.is_empty:
        raise ValueError("Empty stroke outline")
    if ink.covers(LineString(points)):
        return fit_centerline(points), 0
    pieces = []
    start = bends = 0
    for i, (a, b) in enumerate(pairwise(points)):
        chord = LineString((a, b))
        gap = chord - ink
        if gap.length <= 1e-7 or not all(ink.covers(Point(p)) for p in (a, b)):
            continue
        control = _bow(ink, chord, gap)
        if control is None:
            continue
        if start < i:
            pieces.append(fit_centerline(points[start : i + 1]).split()[3:])
        pieces.append(["Q", *map(str, control), *map(str, b)])
        bends += 1
        start = i + 1
    if not pieces:
        return fit_centerline(points), 0
    if start < len(points) - 1:
        pieces.append(fit_centerline(points[start:]).split()[3:])
    tokens = ["M", *map(str, points[0])]
    for part in pieces:
        tokens.extend(part)
    return " ".join(tokens), bends


def _generate(raw: bytes) -> tuple[dict, int]:
    glyph = json.loads(raw)
    paths = []
    bends = 0
    for outline, points in zip(glyph["strokes"], glyph["medians"], strict=True):
        path, count = fit_stroke(outline, points)
        paths.append(path)
        bends += count
    return dict(char=glyph["char"], strokes=glyph["strokes"], centerline=paths), bends


def export_centerlines(graphics: Path, output: Path, *, jobs=2, chars=None) -> dict:
    """Write a new JSON Lines file and matching per-code-point JSON files."""
    with new_directory(output) as stage:
        source = checksum(graphics)
        rows, total = load_source(graphics, chars)
        tracker = Progress(stage, "centerline", len(rows))
        folder = stage / "glyphs"
        folder.mkdir()
        curved = adjusted = 0
        with (stage / "graphics.txt").open("wb") as book, Pool(min(jobs, len(rows))) as pool:
            results = pool.imap(_generate, rows.values(), chunksize=20)
            for done, (glyph, bends) in enumerate(results, 1):
                char = glyph["char"]
                data = encode(glyph) + b"\n"
                book.write(data)
                (folder / filename(char)).write_bytes(data)
                curved += sum("Q" in p or "C" in p for p in glyph["centerline"])
                adjusted += bends
                tracker.report(done, char)
        tracker.path.unlink()
        if checksum(graphics) != source:
            raise ValueError("Input changed during export")
        summary = dict(
            source=source,
            graphics=checksum(stage / "graphics.txt"),
            glyphs=len(rows),
            strokes=total,
            curved=curved,
            bent_chords=adjusted,
        )
        write(stage / "summary.json", summary)
        return summary
