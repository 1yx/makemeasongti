"""Construct a self-contained transfer experiment with drawn, synthetic rectangles.

The three private-use keys identify simple donor drawings. The target 十 has
only a font outline, approximate skeleton and stroke sequence. No seed or old
judgment exists for it. Run this file with a new destination directory.
"""

from __future__ import annotations

import argparse
from pathlib import Path

from songti.files import encode, filename, new_directory, write


def outline(points):
    return "M " + " L ".join(f"{x} {y}" for x, y in points) + " Z"


def cross(key: str, x: int, y: int, dx: int, dy: int):
    left, right, bottom, top = 128, 896, 36, 836
    a, b, c, d = x - dx, x + dx, y - dy, y + dy
    ink = outline(
        [
            (left, d),
            (a, d),
            (a, top),
            (b, top),
            (b, d),
            (right, d),
            (right, c),
            (b, c),
            (b, bottom),
            (a, bottom),
            (a, c),
            (left, c),
        ]
    )
    strokes = [
        outline([(left, d), (right, d), (right, c), (left, c)]),
        outline([(a, top), (b, top), (b, bottom), (a, bottom)]),
    ]
    lines = [[[left + 6, y], [right - 6, y]], [[x, top - 6], [x, bottom + 6]]]
    return ink, dict(char=key, strokes=strokes, medians=lines)


def basic_model():
    return dict(
        glyph=dict(
            type="basic_component",
            strokes=[
                dict(
                    feature="横", start=[12, 43], curveList=[dict(command="h", parameterList=[76])]
                ),
                dict(
                    feature="竖", start=[50, 6], curveList=[dict(command="v", parameterList=[80])]
                ),
            ],
        )
    )


def create(dest: Path):
    donors = [
        ("\ue001", 510, 464, 28, 18),
        ("\ue002", 520, 486, 31, 17),
        ("\ue003", 508, 474, 30, 19),
    ]
    target = ("十", 512, 478, 29, 18)
    with new_directory(dest) as out:
        rows, characters, models = {}, {}, {}
        for char, *dimensions in [*donors, target]:
            ink, _ = cross(char, *dimensions)
            rows[char] = dict(count=2, official=None)
            characters[char] = dict(count=2, sequence=[["横", char, 0], ["竖", char, 1]])
            models[char] = basic_model()
            write(out / "font-inputs" / filename(char), dict(char=char, path=ink))
        write(out / "input.json", rows)
        write(out / "catalog.json", dict(characters=characters, models=models))
        with (out / "seeds.jsonl").open("wb") as file:
            for params in donors:
                file.write(encode(cross(*params)[1]) + b"\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dest", type=Path)
    create(parser.parse_args().dest)
