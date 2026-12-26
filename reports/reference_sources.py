"""Check local external resources against reference_sources.json without fetching assets."""

import argparse
import hashlib
import json
from pathlib import Path


V2 = Path(__file__).resolve().parents[1]
INDEX = Path(__file__).with_suffix(".json")


def fingerprint(path):
    h = hashlib.sha256()
    with path.open("rb") as src:
        for part in iter(lambda: src.read(1024 * 1024), b""):
            h.update(part)
    return h.hexdigest()


def observations(index):
    """Rebuild the source list in its original order, retaining failed observations."""
    rows = {}
    for key, item in index["observations"].items():
        if isinstance(item, str):
            spec = index["files"][item]
            name = f"external/printed/u{ord(key):x}.gif"
            if item != "BOOK/" + name or spec["group"] != "animation":
                raise ValueError("animation index does not match its filename")
            rows[key] = dict(file=name, url=spec["url"], sha256=spec["sha256"])
        else:
            rows[key] = item
    result = json.dumps(rows, ensure_ascii=False).encode()
    expected = index["files"]["BOOK/external/printed/observation-sources.json"]["sha256"]
    if hashlib.sha256(result).hexdigest() != expected:
        raise ValueError("animation index digest mismatch")
    return result


def sample_summary(book, folders):
    """Hash only the external specimens and their axes, excluding path-dependent metadata."""
    def canonical_digest(data):
        blob = json.dumps(data, sort_keys=True, separators=(",", ":"), allow_nan=False)
        return hashlib.sha256(blob.encode()).hexdigest()

    sets = {}
    axes = {}
    for name in folders:
        files = {}
        count = 0
        for path in (book / name / "reference").glob("*.json"):
            sample = json.loads(path.read_bytes())
            key = sample["char"]
            if key in axes or len(sample["strokes"]) != len(sample["medians"]):
                raise ValueError(f"duplicate or incomplete external specimen in {name}")
            files[path.name] = fingerprint(path)
            axes[key] = sample["medians"]
            count += len(sample["medians"])
        sets[name] = dict(files=len(files), pens=count, sha256=canonical_digest(files))
    rows = json.loads((book / "external/printed/annotated-3.json").read_bytes())["rows"]
    if axes != {key: row["axes"] for key, row in rows.items()}:
        raise ValueError("the external atlas does not match the sample medians")
    return dict(groups=sets, characters=len(axes), pens=sum(map(len, axes.values())),
                axes_sha256=canonical_digest(axes))


def main():
    index = json.loads(INDEX.read_bytes())
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=V2.parent.parent)
    parser.add_argument("--gsc", type=Path)
    parser.add_argument("--book", type=Path, default=V2 / "build/book_11062")
    parser.add_argument("--system-fonts", type=Path, default=Path("/System/Library/Fonts"))
    parser.add_argument("--only", nargs="+", choices=sorted(index["groups"]))
    parser.add_argument("--copies", action="store_true", help="check duplicate file locations too")
    parser.add_argument("--samples", action="store_true",
                        help="only compare the rebuilt reference samples and atlas axes")
    parser.add_argument("--emit-observations", type=Path, metavar="NEW_FILE",
                        help="write only the animation source list, refuse to replace files")
    args = parser.parse_args()
    frozen = observations(index)
    if args.samples:
        if args.copies or args.only or args.emit_observations:
            parser.error("--samples is a separate operation")
        current = sample_summary(args.book, index["atlas_order"])
        if current != index["reference_samples"]:
            parser.error("rebuilt reference sample digest mismatch")
        print(f"{current['characters']} samples, {current['pens']} strokes, axes sha256 {current['axes_sha256']}")
        return
    if args.emit_observations:
        if args.copies or args.only:
            parser.error("--emit-observations is a separate operation")
        with args.emit_observations.open("xb") as dst:
            dst.write(frozen)
        print("sha256", hashlib.sha256(frozen).hexdigest())
        return
    roots = dict(V2=V2, ROOT=args.root, GSC=args.gsc or args.root.parent / "gsc_db.csv",
                 BOOK=args.book, SYSTEM_FONTS=args.system_fonts)
    checked = errors = 0
    for name, entry in index["files"].items():
        if args.only and entry["group"] not in args.only:
            continue
        copies = entry.get("copies", []) if args.copies else []
        for location in [name, *copies]:
            prefix, rel = location.split("/", 1)
            if Path(rel).is_absolute() or ".." in Path(rel).parts:
                raise ValueError("unexpected path in source list")
            path = roots[prefix] / rel
            checked += 1
            try:
                if path.stat().st_size != entry["bytes"] or fingerprint(path) != entry["sha256"]:
                    print("changed", location)
                    errors += 1
            except OSError as exc:
                print(type(exc).__name__, location)
                errors += 1
    print(f"{checked} files checked, {errors} missing or different")
    if not checked or errors:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
