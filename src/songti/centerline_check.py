"""Compare a saved SVG centerline with the original ordered polyline and ink."""

from __future__ import annotations

import json
from bisect import bisect_right
from itertools import accumulate, pairwise
from math import ceil, isfinite, sqrt
from multiprocessing import Pool
from pathlib import Path

from shapely.geometry import LineString, Polygon

from songti.batch import code_id
from songti.centerline_records import load_source
from songti.files import checksum, digest, encode, filename, read
from songti.paths import commands

# All measurements are in the source's 1024-unit square.
FLATNESS = 0.01
MAX_DRIFT = 2.048  # 0.2 px at the intended 100 px size


def _flatten(path: str, *, filled=False) -> list[list[complex]]:
    """Sample each Bézier to a chord error bounded by max|B''| / (8 n²)."""
    if not isinstance(path, str):
        raise ValueError("Expected an SVG path")
    line = []
    contours = []
    for op, coords in commands(path):
        if op == "Z" or (op == "M" and line):
            if not filled:
                raise ValueError("Expected one open path")
            if line:
                contours.append(line)
                line = []
            if op == "Z":
                continue
        pts = [complex(float(x), float(y)) for x, y in zip(coords[::2], coords[1::2], strict=True)]
        if op in {"M", "L"}:
            line.append(pts[0])
            continue
        a = line[-1]
        control = [a, *pts]
        degree = len(pts)
        bound = (
            degree
            * (degree - 1)
            * max(abs(control[j] - 2 * control[j + 1] + control[j + 2]) for j in range(degree - 1))
        )
        if not isfinite(bound) or bound > 1e6:
            raise ValueError("Invalid curvature for a glyph")
        n = max(1, ceil(sqrt(bound / (8 * FLATNESS))))
        for i in range(1, n):
            t = i / n
            u = 1 - t
            if op == "Q":
                b, c = pts
                line.append(u * u * a + 2 * u * t * b + t * t * c)
            else:
                b, c, d = pts
                line.append(u**3 * a + 3 * u * u * t * b + 3 * u * t * t * c + t**3 * d)
        line.append(pts[-1])
    if line:
        contours.append(line)
    return contours


def _ink(outline: str):
    # Reconstruct even-odd fill from the saved SVG. The verifier samples
    # original contours with a curvature bound, independent of the fitter.
    ink = Polygon()
    for contour in _flatten(outline, filled=True):
        if len(contour) >= 3:
            ring = Polygon([(z.real, z.imag) for z in contour]).buffer(0)
            ink = ink.symmetric_difference(ring)
    return ink


def _stations(points: list[complex]) -> list[float]:
    distances = list(accumulate((abs(b - a) for a, b in pairwise(points)), initial=0.0))
    if not distances[-1] or not isfinite(distances[-1]):
        raise ValueError("Zero or invalid length")
    return [d / distances[-1] for d in distances]


def _separation(a, sa, b, sb):
    worst = max(abs(a[0] - b[0]), abs(a[-1] - b[-1]))
    for p, s in zip(a[1:-1], sa[1:-1], strict=True):
        i = bisect_right(sb, s)
        if i == len(sb):
            q = b[-1]
        else:
            q = b[i - 1] + (b[i] - b[i - 1]) * ((s - sb[i - 1]) / (sb[i] - sb[i - 1]))
        worst = max(worst, abs(p - q))
    return worst


def measure(path: str, points: list, outline: str) -> tuple[float, list[str]]:
    """Use equal traveled fractions. Between consecutive knots the difference
    of the two polylines is affine, so its norm is largest at a knot.
    """
    [actual] = _flatten(path)
    expected = [complex(x, y) for x, y in points]
    observations = []
    if actual[0] != expected[0] or actual[-1] != expected[-1]:
        observations.append("endpoints")
    sa, sb = _stations(actual), _stations(expected)
    drift = max(_separation(actual, sa, expected, sb), _separation(expected, sb, actual, sa))
    if drift > MAX_DRIFT:
        observations.append("trajectory")
    trace = LineString([(z.real, z.imag) for z in actual])
    if not trace.is_simple:
        observations.append("self-intersection")
    ink = _ink(outline)
    if not ink.covers(trace) and (trace - ink).length > 1e-7:
        observations.append("outside")
    return drift, observations


def inspector_id() -> str:
    return code_id(
        "centerline_check.py", "centerline_records.py", "paths.py", "files.py", "batch.py"
    )


def _inspect(pair: tuple[bytes, bytes]) -> dict:
    raw, original = pair
    record = json.loads(raw)
    source = json.loads(original)
    if not isinstance(record, dict):
        raise ValueError(f"Invalid record for {source['char']}")
    paths = record.get("centerline")
    if (
        set(record) != {"char", "strokes", "centerline"}
        or record["char"] != source["char"]
        or encode(record["strokes"]) != encode(source["strokes"])
        or not isinstance(paths, list)
        or len(paths) != len(source["medians"])
    ):
        raise ValueError(f"Source mismatch or missing centerlines for {source['char']}")
    curved = 0
    peak = 0.0
    issues = []
    for i, (path, points, outline) in enumerate(
        zip(paths, source["medians"], record["strokes"], strict=True), 1
    ):
        try:
            drift, problems = measure(path, points, outline)
        except ValueError as exc:
            raise ValueError(f"{record['char']} #{i}: {exc}") from exc
        if problems:
            issues.append(dict(stroke=i, issues=problems, drift=drift))
        peak = max(peak, drift)
        curved += int("Q" in path or "C" in path)
    return dict(
        source=digest(original), published=digest(raw), max_drift=peak, curved=curved, issues=issues
    )


def _records(graphics, export, order):
    # Verify the actual serialized fields against the source, in input order.
    with (export / "graphics.txt").open("rb") as book:
        for char, raw in zip(order, book, strict=True):
            if (export / "glyphs" / filename(char)).read_bytes() != raw:
                raise ValueError(f"Single file differs from the book for {char}")
            yield raw, graphics[char]


def check_centerlines(
    graphics: Path, export: Path, *, jobs=2, chars=None, measurements: dict | None = None
) -> dict:
    """Recheck the serialized paths against inspected points, without using the fitter."""
    summary = read(export / "summary.json")
    details = summary.get("centerline", summary)
    source_hash = checksum(graphics)
    book_hash = checksum(export / "graphics.txt")
    if source_hash != details.get("source") or book_hash != summary.get("graphics"):
        raise ValueError("Original or exported file changed")
    rows, count = load_source(graphics, chars)
    order = list(rows)
    if {p.name for p in (export / "glyphs").glob("*.json")} != {filename(c) for c in order}:
        raise ValueError("Character inventory differs from the requested export")
    findings = {}
    peak = 0.0
    curves = 0
    with Pool(min(jobs, len(order))) as pool:
        readings = pool.imap(_inspect, _records(rows, export, order), chunksize=20)
        for char, record in zip(order, readings, strict=True):
            peak = max(peak, record["max_drift"])
            curves += record["curved"]
            if measurements is not None:
                measurements[char] = record
            if record["issues"]:
                findings[char] = record["issues"]
    if checksum(graphics) != source_hash or checksum(export / "graphics.txt") != book_hash:
        raise ValueError("Input changed during inspection")
    totals = dict(glyphs=len(order), strokes=count)
    if any(summary.get(k) != v for k, v in totals.items()) or details.get("curved") != curves:
        raise ValueError("Export totals differ from saved files")
    return dict(
        **totals,
        curved=curves,
        source=source_hash,
        inspector=inspector_id(),
        graphics=summary["graphics"],
        max_drift=peak,
        max_drift_px_at_100=peak * 100 / 1024,
        flagged=len(findings),
        issues=findings,
    )
