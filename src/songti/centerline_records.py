"""Read ordered source drawings and validate the public SVG record shape."""

import json
from pathlib import Path

from songti.batch import check_glyph, select
from songti.files import filename
from songti.paths import commands


def load_source(graphics: Path, chars: str | None) -> tuple[dict[str, bytes], int]:
    """Keep input order and exact character identity, including compatibility forms."""
    rows, counts = {}, {}
    with graphics.open("rb") as stream:
        for number, raw in enumerate(stream, 1):
            glyph = json.loads(raw)
            if not isinstance(glyph, dict) or not isinstance(glyph.get("strokes"), list):
                raise ValueError(f"Invalid source on line {number}")
            char = glyph.get("char")
            count = len(glyph["strokes"])
            check_glyph(glyph, char, count)
            if char in rows:
                raise ValueError(f"Duplicate character {char}")
            counts[char] = count
            rows[char] = raw
    order = select(rows, chars)
    return {c: rows[c] for c in order}, sum(counts[c] for c in order)


def check_record(glyph: dict, char: str, count: int) -> None:
    """Accept one open, directed SVG path per stroke. This checks syntax only."""
    filename(char)
    if (
        not isinstance(glyph, dict)
        or set(glyph) != {"char", "strokes", "centerline"}
        or glyph["char"] != char
        or not count
        or any(
            not isinstance(glyph[k], list) or len(glyph[k]) != count
            for k in ("strokes", "centerline")
        )
    ):
        raise ValueError(f"Invalid SVG record for {char}")
    for index, (outline, path) in enumerate(zip(glyph["strokes"], glyph["centerline"]), 1):
        if not isinstance(outline, str) or not outline.strip() or not isinstance(path, str):
            raise ValueError(f"Invalid SVG data for {char} #{index}")
        for j, (op, _) in enumerate(commands(path)):
            if op == "Z" or (j and op == "M"):
                raise ValueError(f"Expected one open centerline for {char} #{index}")
