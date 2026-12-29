"""Export the three GSC tiers and their website manifest from a checked volume.

The website can read the three JSON Lines files directly. No editorial
labels are used to approve drawings or to identify the radical of a character.
"""

from __future__ import annotations

import argparse
import json
import subprocess
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory

from songti.files import (
    digest,
    encode,
    new_directory,
    read,
    snapshot,
    verified,
    verify_snapshot,
    write,
)
from songti.volume import check

TIERS = {1: 3500, 2: 3000, 3: 1605}
RENDER = Path(__file__).with_name("site") / "render.mjs"


def partition(inventory: dict, characters: dict, catalogue: dict) -> dict[str, int]:
    """Use the inventory order, and require agreement on both membership and pen order."""
    if list(inventory) != list(catalogue):
        raise ValueError("Published volume and input inventory differ")
    selected = {}
    for char, meta in inventory.items():
        code = meta.get("official")
        model = characters.get(char, {})
        tier = model.get("tier")
        published = catalogue[char]
        if not code:
            if tier in TIERS or published["reference"] == "GF0023":
                raise ValueError(f"Missing official sequence for {char}")
            continue
        if (
            type(tier) is not int
            or tier not in TIERS
            or published["reference"] != "GF0023"
            or published["status"] != "passed"
            or model.get("code") != code
            or published["seq"] != code
            or len(model["sequence"]) != len(code)
        ):
            raise ValueError(f"Tier or official sequence mismatch for {char}")
        selected[char] = tier
    return selected


def split_drawings(raw: bytes, inventory: dict, levels: dict[str, int], out: Path) -> None:
    """Keep every glyph byte-for-byte, including its terminating newline."""
    lines = {tier: [] for tier in TIERS}
    for char, line in zip(inventory, raw.splitlines(keepends=True), strict=True):
        if json.loads(line)["char"] != char or not line.endswith(b"\n"):
            raise ValueError(f"Unexpected line for {char}")
        if char in levels:
            lines[levels[char]].append(line)
    for tier, records in lines.items():
        (out / f"gsc_tier_{tier}.txt").write_bytes(b"".join(records))


def describe(manifest: dict, levels: dict[str, int], inventory: dict) -> dict:
    """Validate the emitted document, including all one-based source indices."""
    paths = "centerline" if manifest["schema"] == 2 else "medians"
    characters = manifest["characters"]
    if (
        manifest["schema"] not in (1, 2)
        or list(characters) != sorted(levels)
        or manifest["release"]["accepted"] != len(levels)
    ):
        raise ValueError("Invalid website inventory")
    for char, row in characters.items():
        if (
            set(row) != {"tier", "radical", "form", "pos", "parts"}
            or row["tier"] != levels[char]
            or len(row["parts"]) != len(inventory[char]["official"])
            or not all(row["parts"])
            or not row["radical"]
            or not row["pos"]
        ):
            raise ValueError(f"Invalid membership for {char}")
    ids = {}
    for sample in manifest["components"]:
        form = sample["form"]
        source = characters[sample["source"]]
        numbers = [i for i, part in enumerate(source["parts"], 1) if part in sample["ids"]]
        if (
            not numbers
            or form in ids
            or source["form"] != form
            or source["radical"] != sample["radical"]
            or sample["id"] not in sample["ids"]
            or numbers != sample["stroke_numbers"]
            or ("medians" in sample and "centerline" in sample)
            or any(
                len(sample.get(k, [])) != len(numbers)
                for k in ("strokes", paths, "stroke_features")
            )
        ):
            raise ValueError(f"Inconsistent sample for form {form}")
        ids[form] = set(sample["ids"])
    rows = characters.values()
    return dict(
        release=manifest["release"],
        tiers=dict(Counter(levels.values())),
        strokes=sum(len(r["parts"]) for r in rows),
        radicals=len({r["radical"] for r in rows}),
        forms=len({r["form"] for r in rows if r["form"] is not None}),
        samples=len(ids),
        positions=dict(Counter(r["pos"] for r in rows)),
        highlighted=sum(bool(ids.get(r["form"], set()).intersection(r["parts"])) for r in rows),
        unplaced=[ch for ch, row in characters.items() if row["form"] is None],
    )


def render(
    volume: Path, library: Path, unihan: Path, preferred: Path | None, out: Path, stamp: str
) -> dict:
    edition = check(volume)
    library_id = verify_snapshot(library)
    hashes = read(library / "checksums.json")
    inventory = json.loads(verified(library / "input.json", hashes["input.json"]))
    catalog = json.loads(verified(library / "catalog.json", hashes["catalog.json"]))
    levels = partition(inventory, catalog["characters"], read(volume / "catalogue.json"))
    if Counter(levels.values()) != TIERS:
        raise ValueError(f"Expected the complete three GSC tiers: {TIERS}")
    # Exclude non-GSC targets from the choice of a radical's canonical character.
    catalog["characters"] = {ch: catalog["characters"][ch] for ch in levels}
    rs = unihan.read_bytes()
    preferences = preferred.read_bytes() if preferred else b""
    examples = sorted(set("".join(preferences.decode("utf-8-sig").split())))
    if not set(examples) <= levels.keys():
        raise ValueError("Preferred examples must be in the published tiers")
    raw = verified(volume / "graphics.txt", edition["graphics"])
    split_drawings(raw, inventory, levels, out)
    options = dict(
        catalog=catalog, unihan=rs.decode("utf-8-sig"), preferred=examples, generatedAt=stamp
    )
    result = subprocess.run(
        ["node", RENDER, out], input=encode(options), stdout=subprocess.PIPE, check=True
    )
    diagnostics = json.loads(result.stdout)
    report = describe(read(out / "site-manifest.json"), levels, inventory)
    report.update(diagnostics)
    if report["forms"] != report["samples"] + len(report["missing"]):
        raise ValueError("Unaccounted form")
    report["sources"] = dict(
        graphics=edition["graphics"],
        library=library_id,
        unihan=digest(rs),
        preferred=digest(preferences),
    )
    write(out / "summary.json", report)
    snapshot(out)
    return report


def run(
    volume: Path,
    library: Path,
    unihan: Path,
    output: Path,
    preferred: Path | None = None,
    *,
    compare: bool = False,
) -> dict:
    if compare:
        verify_snapshot(output)
        stamp = read(output / "site-manifest.json")["generated_at"]
        with TemporaryDirectory() as folder:
            stage = Path(folder)
            report = render(volume, library, unihan, preferred, stage, stamp)
            if read(stage / "checksums.json") != read(output / "checksums.json"):
                raise ValueError("Website export differs from its inputs")
            return report
    stamp = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    with new_directory(output) as stage:
        return render(volume, library, unihan, preferred, stage, stamp)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("volume", type=Path, help="Output directory of songti publish")
    parser.add_argument("library", type=Path, help="Verified library containing the IDS models")
    parser.add_argument("unihan", type=Path, help="Unihan kRSUnicode records")
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--preferred", type=Path, help="Optional UTF-8 list of preferred illustration sources"
    )
    parser.add_argument(
        "--check", action="store_true", help="Rebuild in isolation and compare all output files"
    )
    args = parser.parse_args()
    try:
        result = run(
            args.volume, args.library, args.unihan, args.output, args.preferred, compare=args.check
        )
    except (OSError, KeyError, ValueError, subprocess.CalledProcessError) as exc:
        parser.error(str(exc))
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
