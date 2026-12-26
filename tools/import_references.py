"""Import independent evidence without exposing templates or previous outcomes to inspection."""

from __future__ import annotations

import argparse
import json
import shutil
from collections import Counter
from pathlib import Path

from songti.files import checksum, digest, filename, new_directory, read, snapshot, verified, write

# Priority is specified before any Song-style draft is evaluated.
REFERENCE = [("Make Me a Hanzi", "vendor/makemeahanzi/graphics.txt")]
REFERENCE += [
    ("AnimCJK/" + lang, f"external/graphics{lang}.txt") for lang in ("ZhHans", "ZhHant", "Ja", "Ko")
]


def kai_medians(raw, row, patches):
    """Versioned corrections apply only to the independent comparison copy."""
    lines = row["medians"]
    patch = patches.get(row["character"])
    if patch is None:
        return lines
    a, b = patch["swap"]
    if digest(raw.rstrip(b"\r\n")) != patch["sha256"] or not 1 <= a < b <= len(lines):
        return None  # Missing comparison evidence forces order review.
    corrected = lines.copy()
    corrected[a - 1], corrected[b - 1] = lines[b - 1], lines[a - 1]
    return corrected


def trajectories(book: Path, rows: dict) -> dict:
    patches = read(book / "data/kai-patches.json")
    refs = {}
    for name, path in REFERENCE:
        with (book / path).open("rb") as stream:
            for raw in stream:
                row = json.loads(raw)
                k = row["character"]
                if k not in rows:
                    continue
                mmh = name == REFERENCE[0][0]
                lines = kai_medians(raw, row, patches) if mmh else row["medians"]
                if lines is None:
                    raise ValueError(f"Stale reference annotation for {k}")
                if k in refs and (
                    refs[k][0] == REFERENCE[0][0]
                    or len(refs[k][2]) == rows[k]["count"]
                    or len(lines) != rows[k]["count"]
                ):
                    continue
                refs[k] = [name, digest(raw.strip()), lines, mmh and k in patches]
    return refs


def checked_readings(checkout: Path, book: Path, out: Path) -> dict:
    interpreters = {
        "observed": ("movie_reading", "sources"),
        "annotated-3": ("reference_atlas", "versions"),
        "corners": ("film_details", None),
    }
    fingerprints = {}
    for reading, (reader, key) in interpreters.items():
        raw = book / f"external/printed/{reading}.json"
        record = read(raw)
        filename_py = f"bench/book/{reader}.py"
        if not any(
            p.is_file() and checksum(p) == record["interpreter"]
            for p in (checkout / filename_py, book / filename_py)
        ):
            raise ValueError(f"Interpreter changed: {filename_py}")
        files = record[key] if key else {"external/printed/readings.json": record["readings"]}
        for path, sha in files.items():
            verified(book / path, sha)
        fingerprints[reading] = dict(
            reader=record["interpreter"], sources=files, input=checksum(raw)
        )
        write(out / "external/printed" / f"{reading}.json", record["rows"])
    return fingerprints


def make_reference(checkout: Path, book: Path, out: Path) -> None:
    table = read(book / "input.json")
    catalog = read(book / "data/catalog.json")["characters"]
    rows = {k: {key: catalog[k][key] for key in ("count", "sequence")} for k in table}
    write(out / "input.json", table)
    write(out / "labels.json", rows)
    font = out / "font-inputs"
    font.mkdir()
    for char in table:
        name = filename(char)
        original = read(book / "data/font-inputs" / name)
        if original["char"] != char:
            raise ValueError(f"Unexpected original: {char}")
        write(font / name, {k: original[k] for k in ("char", "path", "font_sha256")})
    fixed = [
        "order-reference.json",
        "annex-b.json",
        "annex-c.json",
        "visible-standard.json",
        "external/printed-components.json",
        "external/kage/segments.json",
        "external/kage/component-motions.json",
        "external/kage/ordered.json",
        "external/kage/ordered-regional.json",
        "external/kai/regular.ttf",
    ]
    for folder in ("order2/vector-aligned", "visible-standard"):
        files = sorted((book / folder).glob("*.json"))
        if not files:
            raise FileNotFoundError(folder)
        fixed.extend(str(p.relative_to(book)) for p in files)
    for name in fixed:
        (out / name).parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(book / name, out / name)
    sources = checked_readings(checkout, book, out)
    traces = trajectories(book, rows)
    write(out / "traces.json", traces)
    write(
        out / "sources.json",
        dict(
            interpreters=sources,
            trajectories={name: checksum(book / p) for name, p in REFERENCE},
            annotations=checksum(book / "data/kai-patches.json"),
        ),
    )
    print(
        len(table),
        "reference glyphs,",
        len(traces),
        "direct traces",
        Counter(t[0] for t in traces.values()),
    )


def make_controls(book: Path, out: Path) -> None:
    groups = {"confirmed", "rejected", "crossing_before", "crossing_approved"}
    records = []
    for row in read(book / "contrast/manifest.json"):
        if row["group"] not in groups:
            raise ValueError("Unknown regression group")
        data = verified(book / row["file"], row["sha256"])
        if json.loads(data)["char"] != row["char"]:
            raise ValueError("Mislabeled regression sample")
        path = out / row["group"] / "glyphs" / filename(row["char"])
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as stream:
            stream.write(data)
        records.append({k: row[k] for k in ("char", "group", "sha256", "focus")})
    write(out / "labels.json", records)
    print("Regression set", Counter(r["group"] for r in records))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--book", type=Path)
    parser.add_argument("--controls", type=Path)
    args = parser.parse_args()
    book = args.book or args.checkout / "build/book_11062"
    with new_directory(args.output) as out:
        make_reference(args.checkout, book, out)
        print("Reference snapshot", snapshot(out))
    if args.controls:
        with new_directory(args.controls) as out:
            make_controls(book, out)
            print("Regression snapshot", snapshot(out))


if __name__ == "__main__":
    main()
