"""One-way adapter from a local production worktree into self-contained source packs.

Run with an explicit, trusted checkout. Only this tool imports the old Python modules.
The engine is usable without this utility or any production worktree.
"""

from __future__ import annotations

import argparse
import csv
import json
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np

from songti.files import JS, filename, new_directory, read, snapshot, verified, write


def inventory(source, standard):
    with standard.open(encoding="utf-8-sig") as f:
        official = list(csv.DictReader(f, delimiter="\t"))
    codes = {}
    for i, row in enumerate(official, 1):
        k = row["汉字"]
        code = row["笔顺码（1横2竖3撇4点/捺5折）"]
        if (
            int(row["总表序号"]) != i
            or len(code) != int(row["笔画数"])
            or not code
            or set(code) - set("12345")
            or k in codes
        ):
            raise ValueError("官方笔顺表异常 " + k)
        codes[k] = code
    with source.open(encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))
    data = {}
    for row in rows:
        k = row["character"]
        if len(k) != 1 or k in data:
            raise ValueError("字表重复或非单字 " + k)
        data[k] = dict(count=int(row["stroke_count"]), official=codes.get(k))
    if len(codes) != 8105 or list(data)[:8105] != list(codes):
        raise ValueError("官方表与 CSV 顺序不一致")
    return data


def template_index(checkout: Path, data: Path, pool: Path, dest: Path) -> dict:
    """Validate the historical source pool once, then discard decisions and logs."""
    sys.path.insert(0, str(checkout.resolve()))
    try:
        from engine.admission import audit_pass, production_seeds, validate_promoted
        from engine.template_priority import source

        promoted = read(pool / "pool.json")
        veto = read(pool / "quad-veto.json")
        base = production_seeds(data, veto)
        validate_promoted(data, pool / "pool.json", promoted)
        if base.keys() & promoted.keys():
            raise ValueError("Ambiguous template version")
        donors = {c: base[c] for c in sorted(base)}
        for c, row in promoted.items():
            if not audit_pass(row) or row["sha256"] in veto.get(c, {}):
                raise ValueError(f"Unverified recursive source: {c}")
            donors[c] = (pool / "glyphs" / f"{c}.json", row["sha256"], "recursive-quad")
    finally:
        sys.path.pop(0)

    trends = {}
    for item in read(data / "stroke-trends/index.json")["names"].values():
        for kind, samples in item["sigs"].items():
            for c, slot, *_ in samples:
                if c in base and base[c][0].parent == data / "reviewed":
                    trends.setdefault(c, {})[slot - 1] = kind

    templates = {}
    (dest / "glyphs").mkdir(parents=True)
    for c, (path, sha, kind) in donors.items():
        payload = verified(path, sha)
        if json.loads(payload)["char"] != c:
            raise ValueError(f"Mislabeled template: {path}")
        name = filename(c)
        (dest / "glyphs" / name).write_bytes(payload)
        priority = source(data, c, path, kind, [])
        info = dict(sha256=sha, kind=kind, priority=priority, trends=trends.get(c, {}))
        bridge = data / "bridges" / f"wenjin-{name}"
        if priority == "人工确认" and path.parent == data / "reviewed" and bridge.exists():
            record = read(bridge)
            ink = read(data / "font-inputs" / name)
            if record.get("hash") and all(
                record.get(f) == ink.get(f) for f in ("char", "font", "hash")
            ):
                info["seams"] = {
                    key: record.get(key, [])
                    for key in ("bridges", "preserve_bridges", "automatic_bridges")
                }
        templates[c] = info
    write(dest / "index.json", templates)
    return templates


def make_inputs(args, out: Path) -> None:
    book = args.book
    plan = read(book / "plan.json")
    data = book / "data"
    pool = args.pool or Path(plan["pool"]).parent
    frozen = {Path(k).name: v for k, v in plan["hashes"].items()}
    sources = out / "sources"
    sources.mkdir()
    for suffix, explicit in [(".csv", args.csv), (".tsv", args.standard)]:
        p = next(Path(k) for k in plan["hashes"] if k.endswith(suffix))
        (sources / p.name).write_bytes(verified(explicit or p, frozen[p.name]))
    table = inventory(next(sources.glob("*.csv")), next(sources.glob("*.tsv")))
    if list(table.items()) != list(read(book / "input.json").items()):
        raise ValueError("Inventory changed since generation")
    write(out / "input.json", table)

    catalog = read(data / "catalog.json")
    chars = catalog["characters"]
    if not table.keys() <= chars.keys():
        raise ValueError("Incomplete stroke catalog")
    write(out / "catalog.json", {k: catalog[k] for k in ("models", "characters")})
    ink = out / "font-inputs"
    ink.mkdir()
    for char in table:
        name = filename(char)
        original = read(data / "font-inputs" / name)
        if original["char"] != char or not original["path"]:
            raise ValueError(f"Missing or mislabeled original: {char}")
        write(ink / name, {k: original[k] for k in ("char", "path", "font_sha256")})
    for name in ["pool.json", "quad-veto.json"]:
        verified(pool / name, frozen[name])
    templates = template_index(args.checkout, data, pool, out / "templates")
    shutil.copyfile(book / "stroke-bank.npz", out / "stroke-bank.npz")
    # Preserve historical JSON exactly. UTF-8 avoids a temporary four-byte
    # array for every character of the source metadata in every process.
    with np.load(book / "outline-bank.npz", allow_pickle=False) as bank:
        raw = bank["meta"].item()
    meta = json.loads(raw)
    np.savez_compressed(
        out / "outline-bank.npz", meta=raw.encode("utf-8") if isinstance(raw, str) else raw
    )
    if set(meta["classes"]) != templates.keys() or set(meta["roles"]) != table.keys():
        raise ValueError("Atlas does not match the character or template inventory")
    subprocess.run(["node", JS / "structure.mjs", out], check=True)
    print(f"{len(table)} originals, {len(templates)} donor templates")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("checkout", type=Path, help="Trusted v2 checkout")
    parser.add_argument("output", type=Path, help="New local directory")
    parser.add_argument("--book", type=Path)
    parser.add_argument("--pool", type=Path)
    parser.add_argument("--csv", type=Path)
    parser.add_argument("--standard", type=Path)
    args = parser.parse_args()
    args.book = args.book or args.checkout / "build/book_11062"
    with new_directory(args.output) as out:
        make_inputs(args, out)
        print("Input snapshot", snapshot(out))


if __name__ == "__main__":
    main()
