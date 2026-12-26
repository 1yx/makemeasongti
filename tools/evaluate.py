"""Run one independent comparison of inferred and geometrically revised drafts.

Only library/ and reference/ are read from the input packs. Neither generator
receives an audit, and the two versions are never combined or published.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

from songti.batch import select
from songti.comparison import STATES, Audit, compare, state
from songti.files import checksum, digest, encode, filename, new_directory, read, write
from songti.infer import STRATEGIES, infer
from songti.inspect.runner import audit
from songti.repair.runner import revise
from songti.statistics import summarize


def progress(total: int) -> dict:
    return dict(
        title="通用推断与修订对照",
        volume="volume",
        flows=[
            dict(
                title="生成两份候选",
                note="从原墨推断，再从落盘稿提出几何修订。两个版本分开保存。",
                total=total,
                steps=[
                    ["infer", "切分与中线", "generic"],
                    ["revise", "按原墨修订", "proposals"],
                ],
            ),
            *[
                dict(
                    title=label,
                    note="从保存的轮廓和中线重新核对，缺稿仍计入总数。",
                    total=total,
                    steps=[
                        ["browser", "浏览器测量", folder],
                        ["inspect", "独立逐笔复验", folder],
                    ],
                )
                for label, folder in (("推断稿", "qa-generic"), ("修订稿", "qa-proposals"))
            ],
        ],
    )


def _verify_file(folder: Path, name: str, expected: str | None) -> None:
    path = folder / "glyphs" / name
    actual = checksum(path) if path.is_file() else None
    if actual != expected:
        raise ValueError(f"Saved drawing differs from audit: {path}")


def _grid(counts: Counter) -> dict:
    return {
        label: {verdict: counts[label, verdict] for verdict in STATES}
        for label in sorted({key for key, _ in counts})
    }


def attribution(root: Path, inputs: str) -> dict:
    """Join logs only after both independent decisions have been recorded."""
    drafts, revisions = root / "generic", root / "proposals"
    before, after = Audit.load(root / "qa-generic"), Audit.load(root / "qa-proposals")
    run = read(drafts / "run.json")
    edits = read(revisions / "summary.json")
    if inputs != run["inputs"] or inputs != edits["inputs"]:
        raise ValueError("Different libraries were used to generate these drawings")
    keys = run["characters"]
    expected = [Path(filename(c)).stem for c in keys]
    if list(before.rows) != expected or list(after.rows) != expected:
        raise ValueError("Inference and audit inventories differ")
    parents = {}
    searches, warnings = Counter(), Counter()
    for char, key in zip(keys, expected, strict=True):
        name = filename(char)
        original, proposal = before.rows[key], after.rows[key]
        first, last = original["sha256"], proposal["sha256"]
        _verify_file(drafts, name, first)
        _verify_file(revisions, name, last)
        trace = read(drafts / "search" / name)
        change = read(revisions / "edits" / name)
        parents[char] = first
        if first is None:
            if "error" not in trace or change != {"missing": True} or last is not None:
                raise ValueError(f"Missing file disagrees with generation records: {char}")
            continue
        if first != trace["sha256"] or char in trace["donors"]:
            raise ValueError(f"Invalid search provenance: {char}")
        if first != change["parent"] or last != change["sha256"]:
            raise ValueError(f"Incorrect revision parent or drawing: {char}")
        result = state(original)
        searches[trace["search"], result] += 1
        warnings["warning" if trace["unresolved"] else "clean", result] += 1
    if digest(encode(parents)) != edits["source"]:
        raise ValueError("Revision inventory changed")
    return dict(
        strategy=run["strategy"],
        generator=run["code"],
        revision=edits["code"],
        searches=_grid(searches),
        search_warnings=_grid(warnings),
    )


def collect(packs: Path, root: Path) -> dict:
    """Validate an existing run and atomically create its paired reports."""
    data, reference = packs / "library", packs / "reference"
    with new_directory(root / "evaluation") as out:
        original = summarize(data, reference, root / "qa-generic", out / "original")
        revised = summarize(data, reference, root / "qa-proposals", out / "revised")
        changes = compare(root / "qa-generic", root / "qa-proposals", out / "differences")
        if original["inputs"] != revised["inputs"]:
            raise ValueError("The library changed between reports")
        details = attribution(root, original["inputs"])
        result = dict(
            original=original["overall"],
            revised=revised["overall"],
            changed=changes["changed"],
            gained=changes["gained"],
            lost=changes["lost"],
            findings=changes["findings"],
            audits=changes["audits"],
            **details,
        )
        write(out / "report.json", result)
    return result


def run(packs: Path, output: Path, *, chars: str | None, jobs: int, strategy: str) -> dict:
    if jobs < 1 or strategy not in STRATEGIES:
        raise ValueError("Use a positive worker count and a supported search strategy")
    data, reference = packs / "library", packs / "reference"
    table = read(data / "input.json")
    if list(table.items()) != list(read(reference / "input.json").items()):
        raise ValueError("Mismatched inventories")
    total = len(select(table, chars))
    output.mkdir(parents=True)
    watch = output / "progress.json"
    write(watch, progress(total))
    print(f"Monitor configuration: {watch}", file=sys.stderr, flush=True)
    drafts = output / "generic"
    proposals = output / "proposals"
    summary = infer(data, drafts, jobs=jobs, chars=chars, strategy=strategy)
    if not summary["drafts"]:
        # An all-missing selection still has a denominator and two audits.
        (drafts / "glyphs").mkdir(exist_ok=True)
    revise(data, drafts, proposals, jobs=jobs, chars=chars)
    audit(reference, drafts, output / "qa-generic", jobs=jobs, chars=chars)
    audit(reference, proposals, output / "qa-proposals", jobs=jobs, chars=chars)
    return collect(packs, output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("packs", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--collect", action="store_true", help="Only report on four existing output directories"
    )
    parser.add_argument("--chars")
    parser.add_argument("-j", "--jobs", type=int)
    parser.add_argument("--strategy", choices=STRATEGIES)
    args = parser.parse_args()
    try:
        if args.collect:
            if any(v is not None for v in (args.chars, args.strategy, args.jobs)):
                parser.error("--collect uses the selection and strategy from disk")
            report = collect(args.packs, args.output)
        else:
            report = run(
                args.packs,
                args.output,
                chars=args.chars,
                jobs=2 if args.jobs is None else args.jobs,
                strategy=args.strategy or "adaptive",
            )
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(json.dumps(report, ensure_ascii=False))
    return int(any(report[k]["review"] or report[k]["missing"] for k in ("original", "revised")))


if __name__ == "__main__":
    raise SystemExit(main())
