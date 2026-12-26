"""Build core/ and extra/ initial candidates, compatible with reference_rounds.sources."""
import argparse
from collections import Counter
from hashlib import sha256
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unicodedata

ROOT = Path(__file__).resolve().parents[3]
GROUPS = ("core", "extra")


def read(file):
    return json.loads(file.read_bytes())


def digest(file):
    return sha256(file.read_bytes()).hexdigest()


def save(file, obj):
    tmp = file.with_suffix(".writing")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, sort_keys=True), encoding="utf-8")
    tmp.replace(file)


def check_inputs(root, work, expected):
    plan = read(work / "overlap.json")
    if plan["schema"] != 1 or digest(root / "data/catalog.json") != plan["catalog"]:
        raise ValueError("Base catalog changed")
    ext = work / "extended/data"
    if digest(ext / "catalog.json") != plan["expanded"]:
        raise ValueError("Expanded catalog changed")
    groups = {}
    for name in GROUPS:
        file = work / (name + ".txt")
        keys = file.read_text(encoding="utf-8")
        if len(keys) != plan["counts"][name] or digest(file) != plan[name]:
            raise ValueError("Group list changed")
        groups[name] = keys
    keys = "".join(groups.values())
    if (len(keys) != plan["counts"]["total"] or len(keys) != expected or not keys
            or len({unicodedata.normalize("NFD", k) for k in keys}) != len(keys)
            or any(k in "/\\." or k.isspace() for k in keys)):
        raise ValueError("Wrong size, duplicate or invalid inputs")
    if len(plan["inputs"]) != len(keys):
        raise ValueError("Incomplete ink manifest")
    for k in keys:
        name = f"{ord(k):x}.json"
        if digest(ext / "font-inputs" / name) != plan["inputs"][name]:
            raise ValueError(f"Source ink changed for U+{ord(k):X}")
    return groups


def result(folder, keys, ref):
    """Validate completed files, including the independent status of a failed cut."""
    counts = Counter()
    for k in keys:
        cut, glyph, qa = ref.load_candidate(folder, k)
        if not cut["outline_gate"]["passed"]:
            if glyph is not None or not cut.get("review_outlines"):
                raise ValueError("Missing failed-cut diagnostics")
            counts["切分待复核"] += 1
        elif glyph is None or not qa or not {"quad_checks", "ownership_checks"} <= qa.keys():
            raise ValueError(f"Missing QA data for U+{ord(k):X}")
        else:
            counts["已成稿待独立检查"] += 1
    return dict(counts=counts, stamps={k: ref.stamp(folder, k) for k in keys})


def batch(folder, i, keys, jobs, ref):
    # A partial run never exposes a batch as complete. Failed QA can be retried.
    target = folder / f"batch{i:04d}"
    if not target.exists():
        with TemporaryDirectory(dir=folder) as temp:
            stage = Path(temp) / "stage"
            ref.generate(keys, stage, min(jobs, len(keys)), "", frozen=folder, strict=True)
            save(stage / "done.json", result(stage, keys, ref))
            stage.rename(target)
    frozen = read(target / "done.json")
    if frozen != result(target, keys, ref):
        raise ValueError(f"Completed batch changed in {target.name}")
    # Legacy consumers expect group/detail and group/glyphs, not batch subdirectories.
    for sub in ("detail", "glyphs"):
        output = folder / sub
        output.mkdir(exist_ok=True)
        for src in (target / sub).glob("*.json"):
            dest = output / src.name
            link = os.path.relpath(src, output)
            if dest.is_symlink() and os.readlink(dest) == link:
                continue
            dest.symlink_to(link)
    return frozen["counts"]


def build(root, work, expected, selected, jobs, size):
    if jobs < 1 or size < 1:
        raise ValueError("Positive worker and batch sizes are required")
    groups = check_inputs(root, work, expected)
    # generate.py changes cwd at import. All command-line paths are resolved first.
    sys.path.insert(0, str(root))
    import reference_rounds as ref
    if ref.root != root:
        raise ValueError("Engine root mismatch")
    mmh = root / "vendor/makemeahanzi/graphics.txt"
    if not mmh.is_file():
        raise FileNotFoundError(mmh)
    os.environ.update(OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1")
    run = dict(schema=1, inputs=digest(work / "overlap.json"), batch_size=size,
               runner=digest(Path(__file__)), mmh=digest(mmh), policy=ref.policy())
    lock = work / "run-plan.json"
    if lock.exists():
        if read(lock) != run:
            raise ValueError("Changed engine, sources or batch size. Prepare a new workspace")
    else:
        if any((work / name).exists() for name in GROUPS):
            raise ValueError("Untracked group directory")
        save(lock, run)
    # reference_rounds.run checks this summary before accepting the full source.
    summary = work / "report/summary.json"
    summary.parent.mkdir(exist_ok=True)
    counts = Counter()
    completed = []
    for name, keys in groups.items():
        if not keys:
            completed.append(name)
            continue
        folder = work / name
        if selected not in ("both", name):
            if (folder / "completed.json").is_file():
                frozen = read(folder / "completed.json")
                if frozen != result(folder, keys, ref):
                    raise ValueError("Unselected group changed")
                counts.update(frozen["counts"])
                completed.append(name)
            continue
        folder.mkdir(exist_ok=True)
        save(summary, dict(done=False, group=name, counts=counts, total=expected))
        # Core uses the base catalog. Extra needs the overlay in extended/data.
        with ref.runtime(work if name == "extra" else folder):
            ref.build_base(folder, keys)
            for start in range(0, len(keys), size):
                part = keys[start:start + size]
                counts.update(batch(folder, start // size + 1, part, jobs, ref))
                print(name, start + len(part), "/", len(keys), flush=True)
                save(summary, dict(done=False, group=name, counts=counts, total=expected))
            save(folder / "completed.json", result(folder, keys, ref))
            completed.append(name)
    if (check_inputs(root, work, expected) != groups or digest(mmh) != run["mmh"]
            or ref.policy() != run["policy"]):
        raise ValueError("Inputs changed during generation")
    done = len(completed) == len(GROUPS) and sum(counts.values()) == expected
    save(summary, dict(done=done, groups=completed, counts=counts, total=expected))
    print(json.dumps(read(summary), ensure_ascii=False))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT, help="v2 engine root")
    parser.add_argument("--work", type=Path, help="workspace from prepare.mjs")
    parser.add_argument("--expected", type=int, default=7917)
    parser.add_argument("--group", choices=(*GROUPS, "both"), default="both")
    parser.add_argument("--batch-size", type=int, default=96)
    parser.add_argument("-j", type=int, default=2)
    args = parser.parse_args()
    root = args.root.resolve()
    work = (args.work or root / "build/overlap").resolve()
    build(root, work, args.expected, args.group, args.j, args.batch_size)


if __name__ == "__main__":
    main()
