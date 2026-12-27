"""Create a transfer library from neutral source drawings and reviewed donor strokes.

Use this path for a new font. The migration adapter preserves an existing atlas
with additional human measurements, so training on the same set of seed
drawings alone does not reconstruct that particular atlas byte for byte.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import numpy as np
from shapely.errors import GEOSException

from songti.batch import check_glyph
from songti.cut.features import corner_profile, exposed_edges
from songti.cut.features.contour_model import contour_form, register
from songti.cut.features.shape_guard import encode as raster
from songti.cut.features.stroke_summary import visible
from songti.files import JS, checksum, encode, filename, new_directory, read, snapshot, write
from songti.geometry import parse, shape
from songti.paths import validate_path


def append_sample(bank, k, slot, name, vec, glyph):
    """Measure fixed and recursive examples with identical end masks."""
    path = glyph["strokes"][slot - 1]
    line = glyph["medians"][slot - 1]
    original = shape(parse(path))
    poly, cuts = visible(
        original, line, tuple(x == "有" for x in vec[3:]), contour_form(name, vec[0])
    )
    neighbors = (
        [shape(parse(s)) for i, s in enumerate(glyph["strokes"]) if i != slot - 1] if cuts else []
    )
    edge = exposed_edges.measure(original, poly, cuts, vec, neighbors)[0]
    profile = (
        corner_profile.profile(original, True)
        if vec[0] == "垂竖折弯钩"
        else corner_profile.profile(poly)
    )
    points, *metadata = register(poly, vec[0], vec, name, cuts)
    if vec[3:] == ["无", "无"]:
        bank["originals"][str(len(bank["labels"]))] = [path, line]
    x, y, X, Y = original.bounds
    bank.setdefault("ratios", {})[str(len(bank["labels"]))] = (X - x) / (Y - y)
    bank["edges"].append(edge)
    bank["profiles"].append(profile)
    bank["labels"].append([k, name, vec, slot])
    bank["records"].append([points.tolist(), *metadata])


def import_seeds(path: Path, out: Path, labels: dict) -> dict:
    """Read trusted template artwork only, ignoring no malformed records."""
    templates = {}
    with path.open(encoding="utf-8") as stream:
        for line in stream:
            glyph = json.loads(line)
            char = glyph["char"]
            if char in templates or char not in labels:
                raise ValueError(f"Unknown or duplicate seed {char}")
            check_glyph(glyph, char, labels[char]["count"])
            for stroke in glyph["strokes"]:
                validate_path(stroke)
            file = out / "templates/glyphs" / filename(char)
            write(file, glyph)
            templates[char] = dict(
                sha256=checksum(file), kind="human", priority="人工确认", trends={}
            )
    if not templates:
        raise ValueError("At least one donor is required")
    write(out / "templates/index.json", templates)
    return templates


def make_banks(out: Path, templates: dict, labels: dict) -> dict:
    classifier = Path(__file__).with_name("prepare_labels.mjs")
    roles = json.loads(subprocess.check_output(["node", classifier, out]))
    atlas = dict(labels=[], records=[], edges=[], originals={}, profiles=[])
    samples, images, aspects = [], [], []
    skipped = []
    for c in templates:
        glyph = read(out / "templates/glyphs" / filename(c))
        for slot, (item, path, features) in enumerate(
            zip(labels[c]["sequence"], glyph["strokes"], roles["vectors"][c], strict=True), 1
        ):
            name = item[0]
            poly = shape(parse(path))
            if poly.is_empty or poly.geom_type != "Polygon" or not poly.is_valid:
                raise ValueError(f"Seed must be one filled polygon: {c} #{slot}")
            image, aspect = raster(poly)
            samples.append((name, c, slot))
            images.append(image)
            aspects.append(aspect)
            if not features:
                skipped.append([c, slot, "not classified"])
                continue
            try:
                append_sample(atlas, c, slot, name, features, glyph)
            except (ValueError, GEOSException) as exc:
                # Some segmented silhouettes cannot supply a regular contour
                # profile. Keep their raster observations and report the gap.
                skipped.append([c, slot, str(exc)])
    meta = dict(version=15, excluded="", **roles, **atlas)
    np.savez_compressed(out / "outline-bank.npz", meta=encode(meta))
    np.savez_compressed(
        out / "stroke-bank.npz",
        labels=np.asarray(samples, dtype=str),
        images=images,
        aspects=aspects,
        excluded="",
    )
    return dict(
        seeds=len(templates), strokes=len(samples), profiles=len(atlas["labels"]), skipped=skipped
    )


def prepare(source: Path, dest: Path) -> dict:
    table = read(source / "input.json")
    catalog = read(source / "catalog.json")
    chars = catalog["characters"]
    if not table or not table.keys() <= chars.keys():
        raise ValueError("Incomplete inventory")
    with new_directory(dest) as out:
        for char in table:
            name = filename(char)
            ink = read(source / "font-inputs" / name)
            if ink["char"] != char:
                raise ValueError(f"Wrong font identifier for {char}")
            validate_path(ink["path"])
            if not chars[char]["count"] or chars[char]["count"] != len(chars[char]["sequence"]):
                raise ValueError(f"Incomplete stroke metadata for {char}")
            write(out / "font-inputs" / name, ink)
        write(out / "input.json", table)
        write(out / "catalog.json", catalog)
        subprocess.run(["node", JS / "structure.mjs", out], check=True)
        templates = import_seeds(source / "seeds.jsonl", out, chars)
        stats = make_banks(out, templates, chars)
        write(out / "training.json", stats)
        snapshot(out)
    return stats
