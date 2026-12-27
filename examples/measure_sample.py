"""Demonstrate independent measurements on the synthetic cross.

This geometry-only example uses no external fonts or reference trajectories.
It cannot issue publication evidence. Try swapping direction while keeping
exactly the same silhouette and observe which measurements can detect it.
"""

from __future__ import annotations

import argparse
import json
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory

from songti.files import filename, read, write
from songti.inspect import independent, resources


def export_demo(output: Path, glyph: dict, reversed_line: dict, report: dict) -> None:
    """Embed the measured paths, never data-dependent markup or remote resources."""
    if output.suffix.lower() != ".html":
        raise ValueError("Use a new .html file for the preview")
    template = Path(__file__).with_name("direction.html").read_text(encoding="utf-8")
    data = dict(
        strokes=glyph["strokes"], tracks=[glyph["medians"], reversed_line["medians"]], report=report
    )
    payload = json.dumps(data, ensure_ascii=True, allow_nan=False).replace("<", "\\u003c")
    marker = "<!--MEASURED_CROSS-->"
    if template.count(marker) != 1:
        raise ValueError("Missing example data placeholder")
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("x", encoding="utf-8") as file:
        file.write(template.replace(marker, payload))


def compare(source: Path, drawings: Path, *, html: Path | None = None) -> dict:
    char = "十"
    name = filename(char)
    with TemporaryDirectory() as tmp:
        reference = Path(tmp)
        # Only the uncut ink and the example's hand-authored order reach the
        # inspector. The training library and its traces are unnecessary.
        write(reference / "font-inputs" / name, read(source / "font-inputs" / name))
        write(reference / "input.json", {char: {"official": None}})
        write(reference / "order-reference.json", {"codes": {char: "12"}})
        resources.configure(reference)
        saved = drawings / "glyphs" / name
        original = independent.inspect(char, saved)
        glyph = read(saved)
        changed = deepcopy(glyph)
        changed["medians"][0].reverse()
        negative = reference / "negative.json"
        write(negative, changed)
        reversed_line = independent.inspect(char, negative)
    report = {
        key: {k: row[k] for k in ("pixels", "issues")}
        for key, row in (("original", original), ("reversed_first", reversed_line))
    }
    if html is not None:
        export_demo(html, glyph, changed, report)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("drawings", type=Path)
    parser.add_argument("--html", type=Path, help="Also write a new standalone direction demo")
    args = parser.parse_args()
    try:
        result = compare(args.source, args.drawings, html=args.html)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(json.dumps(result, ensure_ascii=False, indent=2))
